import { applyRosterImport } from "~/app/api/admin/bulkLoadCommittees/bulkLoadUtils";
import type { RosterEntry } from "~/app/api/admin/bulkLoadCommittees/rosterFormats/types";
import { prismaMock, rawQueryMock } from "../../utils/mocks";
import { Prisma } from "@prisma/client";
import type { CommitteeList, CommitteeMembership } from "@prisma/client";
import {
  createMockCommitteeListRow,
  createMockCommitteeTerm,
  createMockGovernanceConfig,
  createMockMembership,
  echoMembershipWrites,
  createMockVoterRecord,
  DEFAULT_ACTIVE_TERM_ID,
  expectAuditLogCreate,
  expectMembershipCreate,
  expectMembershipUpdate,
  expectMembershipExitWrite,
  firstCallArg,
  getAuditLogMock,
  getMembershipMock,
  jsonContaining,
  resolvesTo,
  selectedRow,
} from "../../utils/testUtils";
import * as committeeValidation from "~/app/api/lib/committeeValidation";
import type * as CommitteeValidationModule from "~/app/api/lib/committeeValidation";
import * as seatUtils from "~/app/api/lib/seatUtils";
import type { ExitReportState } from "~/app/api/lib/membershipExit";
import { CLEARED_LETTER_FIELDS } from "~/lib/resignationLetter";

jest.mock("~/app/api/lib/committeeValidation", () => {
  const actual = jest.requireActual<typeof CommitteeValidationModule>(
    "~/app/api/lib/committeeValidation",
  );
  return {
    ...actual,
    getActiveTerm: jest.fn(),
    getGovernanceConfig: jest.fn(),
  };
});

jest.mock("~/app/api/lib/seatUtils", () => ({
  // The activation (seat choice and write) runs for real, so its membership and Seat
  // reads and writes reach prismaMock.
  ...jest.requireActual<typeof seatUtils>("~/app/api/lib/seatUtils"),
  ensureSeatsExist: jest.fn(),
}));

const getActiveTermMock = jest.mocked(committeeValidation.getActiveTerm);
const getGovernanceConfigMock = jest.mocked(
  committeeValidation.getGovernanceConfig,
);
const ensureSeatsExistMock = jest.mocked(seatUtils.ensureSeatsExist);

/**
 * A canonical roster entry, as a parser would produce it. The importer sees only these —
 * never a source file's column names.
 */
type RosterEntryOverrides = {
  vrcnum: string;
  cityTown: string;
  legDistrict?: number;
  electionDistrict?: number;
  name?: string;
  address1?: string;
  city?: string;
  state?: string;
  zip?: string;
  membershipType?: RosterEntry["membershipType"];
};

/** What the importer selects from the memberships it reconciles. */
type CommitteeMemberRow = {
  id: string;
  voterRecordId: string;
  exitReportedAt?: Date | null;
  exitReportedById?: string | null;
  exitReportedKind?: "RESIGNATION" | "REMOVAL" | null;
};

let nextSourceRow = 2;

const rosterEntry = ({
  vrcnum,
  cityTown,
  legDistrict = 1,
  electionDistrict = 1,
  name = "John Doe",
  address1 = "123 Main St",
  city = "Testville",
  state = "NY",
  zip = "14604",
  membershipType = "PETITIONED",
}: RosterEntryOverrides): RosterEntry => ({
  vrcnum,
  committee: { cityTown, legDistrict, electionDistrict },
  claimed: { name, address1, city, state, zip },
  membershipType,
  sourceRow: nextSourceRow++,
});

/** `select: { ...EXIT_REPORT_STATE_SELECT, voterRecordId: true }` */
type ActiveMembershipExitState = ExitReportState &
  Pick<CommitteeMembership, "voterRecordId">;

type Where = Record<string, unknown>;

/** Whether a row satisfies the subset of Prisma `where` syntax the importer uses. */
function rowMatches(row: Record<string, unknown>, where: Where): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "NOT") return !rowMatches(row, condition as Where);
    if (key === "voterRecordId_committeeListId_termId") {
      return rowMatches(row, condition as Where);
    }
    const value = row[key];
    if (condition instanceof Date) {
      return value instanceof Date && value.getTime() === condition.getTime();
    }
    if (condition !== null && typeof condition === "object") {
      if ("in" in condition) return (condition.in as unknown[]).includes(value);
      if ("not" in condition) return value !== condition.not;
    }
    return value === condition;
  });
}

/** Only the selected columns, as Prisma returns them. */
function project(
  row: CommitteeMembership,
  select: Record<string, boolean> | undefined,
): Partial<CommitteeMembership> {
  if (!select) return { ...row };
  return Object.fromEntries(
    Object.entries(row).filter(([key]) => select[key] === true),
  );
}

/** P2002 from the one-active-membership-per-term partial unique index. */
const activeMembershipPerTermConflict = () =>
  new Prisma.PrismaClientKnownRequestError("Unique constraint", {
    code: "P2002",
    clientVersion: "5.0.0",
    meta: { target: ["voterRecordId", "termId"] },
  });

/**
 * An in-memory CommitteeMembership table behind prismaMock, for tests that follow a voter
 * across committees. Reads honour `select`, and a $transaction whose callback throws rolls
 * the table back, as the database would. `refuseCreate` lets a test make the database
 * refuse a particular insert. Committee locks are recorded per transaction.
 */
function useMembershipTable(
  initialRows: Partial<CommitteeMembership>[],
  {
    refuseCreate,
  }: {
    refuseCreate?: (data: Partial<CommitteeMembership>) => Error | null;
  } = {},
) {
  let rows = initialRows.map((row) =>
    createMockMembership({ termId: DEFAULT_ACTIVE_TERM_ID, ...row }),
  );
  let created = 0;
  const locksByTransaction: number[][] = [];

  const runTransaction = async (
    callback: (tx: typeof prismaMock) => Promise<unknown>,
  ) => {
    // A runaway retry loop would otherwise never yield to Jest's timeout.
    if (locksByTransaction.length >= 10) {
      throw new Error("Too many import transactions: a retry loop never ends");
    }
    locksByTransaction.push([]);
    const snapshot = rows.map((row) => ({ ...row }));
    try {
      return await callback(prismaMock);
    } catch (error) {
      rows = snapshot;
      throw error;
    }
  };
  // $transaction's overloads can't type an implementation that takes only a callback.
  prismaMock.$transaction.mockImplementation(runTransaction as never);
  rawQueryMock("$queryRaw").mockImplementation((
    _sql: TemplateStringsArray,
    lockedId: unknown,
  ) => {
    if (typeof lockedId === "number") {
      const current = locksByTransaction[locksByTransaction.length - 1];
      if (current && !current.includes(lockedId)) current.push(lockedId);
    }
    return Promise.resolve([]);
  });

  const membership = getMembershipMock(prismaMock);
  membership.findMany.mockImplementation(
    (args: { where: Where; select?: Record<string, boolean> }) =>
      resolvesTo(
        rows
          .filter((row) => rowMatches(row, args.where))
          .map((row) => project(row, args.select)),
      ),
  );
  membership.findFirst.mockImplementation(
    (args: { where: Where; select?: Record<string, boolean> }) => {
      const row = rows.find((candidate) => rowMatches(candidate, args.where));
      return resolvesTo(row ? project(row, args.select) : null);
    },
  );
  membership.findUnique.mockImplementation(
    (args: { where: Where; select?: Record<string, boolean> }) => {
      const row = rows.find((candidate) => rowMatches(candidate, args.where));
      return resolvesTo(row ? project(row, args.select) : null);
    },
  );
  membership.update.mockImplementation(
    (args: { where: Where; data: Partial<CommitteeMembership> }) => {
      const row = rows.find((candidate) => rowMatches(candidate, args.where));
      if (!row) {
        return Promise.reject(
          new Prisma.PrismaClientKnownRequestError("Record not found", {
            code: "P2025",
            clientVersion: "5.0.0",
          }),
        );
      }
      Object.assign(
        row,
        Object.fromEntries(
          Object.entries(args.data).filter(([, value]) => value !== undefined),
        ),
      );
      return resolvesTo({ ...row });
    },
  );
  membership.create.mockImplementation(
    (args: { data: Partial<CommitteeMembership> }) => {
      const refusal = refuseCreate?.(args.data);
      if (refusal) return Promise.reject(refusal);
      created += 1;
      const row = createMockMembership({
        id: `m-created-${created}`,
        ...args.data,
      });
      rows.push(row);
      return resolvesTo({ ...row });
    },
  );

  return {
    row: (id: string) => rows.find((candidate) => candidate.id === id),
    /** `[voterRecordId, committeeListId]` for every ACTIVE row, sorted. */
    activeSeats: () =>
      rows
        .filter((row) => row.status === "ACTIVE")
        .map((row) => [row.voterRecordId, row.committeeListId] as const)
        .sort(([left], [right]) => left.localeCompare(right)),
    locksByTransaction,
  };
}

/**
 * An in-memory CommitteeList table: planning finds a committee only if it exists, and
 * `upsert` resolves the row its unique key names, creating it from `create` if absent.
 */
function useCommitteeTable(existing: Partial<CommitteeList>[]) {
  const committees = existing.map((row) => createMockCommitteeListRow(row));
  let nextId = 900;
  type CommitteeKey = Pick<
    CommitteeList,
    "cityTown" | "legDistrict" | "electionDistrict" | "termId"
  >;
  const find = (key: CommitteeKey) =>
    committees.find(
      (row) =>
        row.cityTown === key.cityTown &&
        row.legDistrict === key.legDistrict &&
        row.electionDistrict === key.electionDistrict &&
        row.termId === key.termId,
    );

  const byKey = (where: Prisma.CommitteeListWhereUniqueInput) => {
    const key = where.cityTown_legDistrict_electionDistrict_termId;
    if (!key) throw new Error("Expected a lookup by the committee's unique key");
    return find(key);
  };

  prismaMock.committeeList.findUnique.mockImplementation(
    (args: Prisma.CommitteeListFindUniqueArgs) =>
      resolvesTo<CommitteeList | null>(byKey(args.where) ?? null),
  );
  prismaMock.committeeList.upsert.mockImplementation(
    (args: Prisma.CommitteeListUpsertArgs) => {
      const existingRow = byKey(args.where);
      if (existingRow) return resolvesTo<CommitteeList>(existingRow);
      const { cityTown, legDistrict, electionDistrict, termId } = args.create;
      const createdRow = createMockCommitteeListRow({
        id: nextId++,
        cityTown,
        legDistrict,
        electionDistrict,
        termId,
      });
      committees.push(createdRow);
      return resolvesTo<CommitteeList>(createdRow);
    },
  );
}

/** Every planning lookup finds a voter matching the roster entry's defaults. */
function useMatchingVoterRecords() {
  prismaMock.voterRecord.findUnique.mockImplementation(
    (args: Prisma.VoterRecordFindUniqueArgs) =>
      resolvesTo(
        createMockVoterRecord({
          VRCNUM: args.where.VRCNUM,
          firstName: "John",
          middleInitial: null,
          lastName: "Doe",
          houseNum: 123,
          street: "Main St",
          apartment: null,
          city: "Testville",
          state: "NY",
          zipCode: "14604",
        }),
      ),
  );
}

const OLD_CITY_ID = 101;
const NEW_CITY_ID = 202;
const oldCityIdentity = {
  cityTown: "OLD CITY",
  legDistrict: 1,
  electionDistrict: 1,
  termId: DEFAULT_ACTIVE_TERM_ID,
};
const newCityIdentity = {
  cityTown: "NEW CITY",
  legDistrict: 1,
  electionDistrict: 2,
  termId: DEFAULT_ACTIVE_TERM_ID,
};

describe("bulkLoadCommittees import from canonical roster entries", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    nextSourceRow = 2;

    getActiveTermMock.mockResolvedValue(createMockCommitteeTerm());
    getGovernanceConfigMock.mockResolvedValue(
      createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
    );
    getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
    prismaMock.voterRecord.findMany.mockImplementation((args) => {
      const ids = (args?.where?.VRCNUM as { in?: string[] })?.in ?? [];
      return resolvesTo(ids.map((VRCNUM) => createMockVoterRecord({ VRCNUM })));
    });
    ensureSeatsExistMock.mockResolvedValue(undefined);
    echoMembershipWrites();
  });

  it("creates CommitteeMembership records and does not write legacy voterRecord.committeeId", async () => {
    const entries = [
      rosterEntry({
        vrcnum: "VRC001",
        cityTown: "TEST CITY",
      }),
    ];

    prismaMock.voterRecord.findUnique.mockResolvedValue(
      createMockVoterRecord({
        VRCNUM: "VRC001",
        firstName: "John",
        middleInitial: null,
        lastName: "Doe",
        houseNum: 123,
        street: "Main St",
        apartment: null,
        city: "Testville",
        state: "NY",
        zipCode: "14604",
      }),
    );

    prismaMock.committeeList.upsert.mockResolvedValue(
      createMockCommitteeListRow({
        id: 101,
        cityTown: "TEST CITY",
        electionDistrict: 1,
      }),
    );
    prismaMock.$queryRaw.mockResolvedValue([]);

    getMembershipMock(prismaMock).findMany.mockResolvedValue([]);
    getMembershipMock(prismaMock).findUnique.mockResolvedValue(null);
    getMembershipMock(prismaMock).create.mockResolvedValue(
      createMockMembership({
        voterRecordId: "VRC001",
        committeeListId: 101,
        status: "ACTIVE",
        seatNumber: 1,
      }),
    );

    const {
      applied: { discrepancies },
    } = await applyRosterImport({ entries, rejected: [] });

    expect(discrepancies.size).toBe(0);
    expect(prismaMock.committeeList.upsert).toHaveBeenCalled();
    expect(ensureSeatsExistMock).toHaveBeenCalledWith(
      101,
      DEFAULT_ACTIVE_TERM_ID,
      expect.objectContaining({
        tx: prismaMock,
        maxSeats: 4,
      }),
    );
    expect(getMembershipMock(prismaMock).create).toHaveBeenCalledWith(
      expectMembershipCreate({
        voterRecordId: "VRC001",
        committeeListId: 101,
        termId: DEFAULT_ACTIVE_TERM_ID,
        status: "ACTIVE",
        membershipType: "PETITIONED",
        seatNumber: 1,
      }),
    );
    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
      expectAuditLogCreate({
        action: "MEMBER_ACTIVATED",
        entityType: "CommitteeMembership",
        metadata: jsonContaining({
          source: "bulk_import_sync",
        }),
      }),
    );
    expect(prismaMock.voterRecord.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.committeeList.deleteMany).not.toHaveBeenCalled();
  });

  it("reports a live active-elsewhere conflict as skipped rather than as an activation", async () => {
    const entries = [
      rosterEntry({ vrcnum: "VRC_OK", cityTown: "TEST CITY" }),
      rosterEntry({ vrcnum: "VRC_RACED", cityTown: "TEST CITY" }),
    ];

    prismaMock.voterRecord.findUnique.mockImplementation(
      (args: Prisma.VoterRecordFindUniqueArgs) =>
        resolvesTo(
          createMockVoterRecord({
            VRCNUM: args.where.VRCNUM,
            firstName: "John",
            middleInitial: null,
            lastName: "Doe",
            houseNum: 123,
            street: "Main St",
            apartment: null,
            city: "Testville",
            state: "NY",
            zipCode: "14604",
          }),
        ),
    );
    prismaMock.committeeList.upsert.mockResolvedValue(
      createMockCommitteeListRow({
        id: 101,
        cityTown: "TEST CITY",
        electionDistrict: 1,
      }),
    );
    prismaMock.$queryRaw.mockResolvedValue([]);

    // Planning reads the active memberships in bulk and sees none; by the time the
    // committee transaction checks each voter, VRC_RACED has become active elsewhere.
    getMembershipMock(prismaMock).findMany.mockResolvedValue([]);
    getMembershipMock(prismaMock).findFirst.mockImplementation(
      (args: { where: { voterRecordId: string } }) =>
        resolvesTo(
          args.where.voterRecordId === "VRC_RACED"
            ? createMockMembership({
                id: "m-elsewhere",
                voterRecordId: "VRC_RACED",
                committeeListId: 999,
                status: "ACTIVE",
              })
            : null,
        ),
    );
    getMembershipMock(prismaMock).findUnique.mockResolvedValue(null);
    getMembershipMock(prismaMock).create.mockResolvedValue(
      createMockMembership({
        voterRecordId: "VRC_OK",
        committeeListId: 101,
        status: "ACTIVE",
        seatNumber: 1,
      }),
    );

    const { plan, applied } = await applyRosterImport({
      entries,
      rejected: [],
    });

    // The plan still says what was planned.
    expect(plan.counts.activations).toBe(2);
    expect(plan.counts.discrepancies).toBe(0);
    expect(plan.discrepancies.has("VRC_RACED")).toBe(false);

    // The applied summary says what happened.
    expect(applied.counts).toEqual({
      activations: 1,
      removals: 0,
      discrepancies: 1,
      skippedActivations: 1,
      unchanged: 0,
    });
    expect(applied.activations).toEqual([
      expect.objectContaining({ voterRecordId: "VRC_OK", seatNumber: 1 }),
    ]);
    expect(applied.skippedActivations).toEqual([
      expect.objectContaining({
        voterRecordId: "VRC_RACED",
        membershipType: "PETITIONED",
        reason: "active-elsewhere",
      }),
    ]);
    expect(applied.discrepancies.size).toBe(plan.discrepancies.size + 1);
    expect(
      applied.discrepancies.get("VRC_RACED")?.discrepancies
        .alreadyActiveInAnotherCommittee,
    ).toBeDefined();

    expect(getMembershipMock(prismaMock).create).toHaveBeenCalledTimes(1);
    const createArgs = firstCallArg<{ data: { voterRecordId: string } }>(
      getMembershipMock(prismaMock).create,
    );
    expect(createArgs.data.voterRecordId).toBe("VRC_OK");
    expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
  });

  it("re-activates existing membership instead of writing legacy fields", async () => {
    const entries = [
      rosterEntry({
        vrcnum: "VRC002",
        cityTown: "TEST CITY",
        name: "Jane Doe",
      }),
    ];

    prismaMock.voterRecord.findUnique.mockResolvedValue(
      createMockVoterRecord({
        VRCNUM: "VRC002",
        firstName: "Jane",
        middleInitial: null,
        lastName: "Doe",
        houseNum: 123,
        street: "Main St",
        apartment: null,
        city: "Testville",
        state: "NY",
        zipCode: "14604",
      }),
    );

    prismaMock.committeeList.upsert.mockResolvedValue(
      createMockCommitteeListRow({
        id: 102,
        cityTown: "TEST CITY",
        electionDistrict: 1,
      }),
    );
    prismaMock.$queryRaw.mockResolvedValue([]);

    getMembershipMock(prismaMock).findMany.mockResolvedValue([]);
    getMembershipMock(prismaMock).findUnique.mockResolvedValue(
      createMockMembership({
        id: "m-existing",
        voterRecordId: "VRC002",
        committeeListId: 102,
        termId: DEFAULT_ACTIVE_TERM_ID,
        status: "REMOVED",
        membershipType: null,
        seatNumber: null,
      }),
    );

    await applyRosterImport({ entries, rejected: [] });

    expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
      expectMembershipUpdate(
        {
          status: "ACTIVE",
          membershipType: "PETITIONED",
          seatNumber: 1,
        },
        { id: "m-existing" },
      ),
    );
    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
      expectAuditLogCreate({
        action: "MEMBER_ACTIVATED",
        entityType: "CommitteeMembership",
        metadata: jsonContaining({
          source: "bulk_import_sync",
        }),
      }),
    );
    expect(prismaMock.voterRecord.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.committeeList.deleteMany).not.toHaveBeenCalled();
  });

  describe("a member the file lists in the committee they already have a row in", () => {
    const OLD_ACTIVATED_AT = new Date("2025-01-15T12:00:00.000Z");

    const entries = () => [
      rosterEntry({
        vrcnum: "VRC002",
        cityTown: "TEST CITY",
        name: "Jane Doe",
      }),
    ];

    /** Jane's row in TEST CITY (id 102); `activeAtPlan` says whether planning sees it ACTIVE. */
    const setupJane = (
      existing: Parameters<typeof createMockMembership>[0],
      { activeAtPlan }: { activeAtPlan: boolean },
    ) => {
      prismaMock.voterRecord.findUnique.mockResolvedValue(
        createMockVoterRecord({
          VRCNUM: "VRC002",
          firstName: "Jane",
          middleInitial: null,
          lastName: "Doe",
          houseNum: 123,
          street: "Main St",
          apartment: null,
          city: "Testville",
          state: "NY",
          zipCode: "14604",
        }),
      );
      prismaMock.committeeList.findUnique.mockResolvedValue(
        selectedRow<{ id: number }>({ id: 102 }),
      );
      prismaMock.committeeList.upsert.mockResolvedValue(
        createMockCommitteeListRow({
          id: 102,
          cityTown: "TEST CITY",
          electionDistrict: 1,
        }),
      );
      prismaMock.$queryRaw.mockResolvedValue([]);
      getMembershipMock(prismaMock).findMany.mockImplementation(
        (args?: Prisma.CommitteeMembershipFindManyArgs) => {
          if (!activeAtPlan || args?.where?.status !== "ACTIVE") {
            return resolvesTo([]);
          }
          // Planning asks by voter (active-elsewhere) and by committee (removals);
          // the apply transaction asks by committee with the exit-report select.
          return resolvesTo([
            selectedRow<CommitteeMemberRow & { committeeListId: number }>({
              id: "m-existing",
              voterRecordId: "VRC002",
              committeeListId: 102,
            }),
          ]);
        },
      );
      getMembershipMock(prismaMock).findUnique.mockResolvedValue(
        createMockMembership({
          id: "m-existing",
          voterRecordId: "VRC002",
          committeeListId: 102,
          termId: DEFAULT_ACTIVE_TERM_ID,
          membershipType: "PETITIONED",
          activatedAt: OLD_ACTIVATED_AT,
          ...existing,
        }),
      );
    };

    it("gives a removed member the import re-seats a new start date", async () => {
      setupJane(
        { status: "REMOVED", seatNumber: null },
        { activeAtPlan: false },
      );
      const before = Date.now();

      const { applied } = await applyRosterImport({
        entries: entries(),
        rejected: [],
      });

      const { data } = firstCallArg<{ data: { activatedAt: Date } }>(
        getMembershipMock(prismaMock).update,
      );
      expect(data).toMatchObject({ status: "ACTIVE" });
      expect(data.activatedAt.getTime()).toBeGreaterThanOrEqual(before);
      expect(applied.counts).toMatchObject({ activations: 1, unchanged: 0 });
    });

    it("leaves an already-ACTIVE member untouched: no write, no audit, counted as unchanged", async () => {
      setupJane(
        {
          status: "ACTIVE",
          seatNumber: 1,
          confirmedAt: new Date("2025-02-01T12:00:00.000Z"),
          petitionVoteCount: 42,
          petitionPrimaryDate: new Date("2024-06-25T12:00:00.000Z"),
        },
        { activeAtPlan: true },
      );

      const { plan, applied } = await applyRosterImport({
        entries: entries(),
        rejected: [],
      });

      expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
      expect(getMembershipMock(prismaMock).create).not.toHaveBeenCalled();
      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
      expect(plan.counts).toMatchObject({ activations: 0, unchanged: 1 });
      expect(applied.activations).toEqual([]);
      expect(applied.counts).toMatchObject({
        activations: 0,
        removals: 0,
        skippedActivations: 0,
        unchanged: 1,
      });
    });

    it("leaves a member who became ACTIVE after planning untouched, counted as unchanged", async () => {
      setupJane({ status: "ACTIVE", seatNumber: 1 }, { activeAtPlan: false });

      const { plan, applied } = await applyRosterImport({
        entries: entries(),
        rejected: [],
      });

      expect(plan.counts).toMatchObject({ activations: 1, unchanged: 0 });
      expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
      expect(applied.counts).toMatchObject({ activations: 0, unchanged: 1 });
    });
  });

  describe("a pending Exit Report", () => {
    const REPORTED_AT = new Date("2026-10-30T15:04:05.678Z");

    const setupJaneInCommittee = (
      existing: Parameters<typeof createMockMembership>[0],
    ) => {
      prismaMock.voterRecord.findUnique.mockResolvedValue(
        createMockVoterRecord({
          VRCNUM: "VRC002",
          firstName: "Jane",
          middleInitial: null,
          lastName: "Doe",
          houseNum: 123,
          street: "Main St",
          apartment: null,
          city: "Testville",
          state: "NY",
          zipCode: "14604",
        }),
      );
      prismaMock.committeeList.upsert.mockResolvedValue(
        createMockCommitteeListRow({
          id: 102,
          cityTown: "TEST CITY",
          electionDistrict: 1,
        }),
      );
      prismaMock.$queryRaw.mockResolvedValue([]);
      prismaMock.committeeMembership.findMany.mockResolvedValue([]);
      prismaMock.committeeMembership.findUnique.mockResolvedValue(
        createMockMembership({
          id: "m-existing",
          voterRecordId: "VRC002",
          committeeListId: 102,
          termId: DEFAULT_ACTIVE_TERM_ID,
          membershipType: "PETITIONED",
          ...existing,
        }),
      );
    };

    const entries = [
      rosterEntry({
        vrcnum: "VRC002",
        cityTown: "TEST CITY",
        name: "Jane Doe",
      }),
    ];

    it("stays intact when the import re-lists the ACTIVE member", async () => {
      setupJaneInCommittee({
        status: "ACTIVE",
        seatNumber: 1,
        exitReportedAt: REPORTED_AT,
        exitReportedById: "leader-1",
        exitReportedKind: "RESIGNATION",
        removalReason: "OTHER",
        removalNotes: "Moving away",
      });

      const { applied } = await applyRosterImport({ entries, rejected: [] });

      // The row is not written at all, so the report and its exit fields stand.
      expect(prismaMock.committeeMembership.update).not.toHaveBeenCalled();
      expect(applied.counts).toMatchObject({ activations: 0, unchanged: 1 });
    });

    it("is not involved when a REMOVED member is reactivated, whose exit fields are cleared", async () => {
      setupJaneInCommittee({
        status: "REMOVED",
        seatNumber: null,
        removalReason: "PARTY_CHANGE",
        removalNotes: "Old removal",
      });

      await applyRosterImport({ entries, rejected: [] });

      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipUpdate(
          {
            status: "ACTIVE",
            resignationDateReceived: null,
            resignationMethod: null,
            removalReason: null,
            removalNotes: null,
          },
          { id: "m-existing" },
        ),
      );
    });

    it("clears a RESIGNED member's Resignation Letter columns on reactivation (ticket 08 decision 15)", async () => {
      setupJaneInCommittee({
        status: "RESIGNED",
        seatNumber: null,
        resignationLetterKey: "resignation-letters/m-existing/a.pdf",
        resignationLetterContentType: "application/pdf",
        resignationLetterFileName: "a.pdf",
      });

      await applyRosterImport({ entries, rejected: [] });

      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipUpdate(
          { status: "ACTIVE", ...CLEARED_LETTER_FIELDS },
          { id: "m-existing" },
        ),
      );
    });

    it("is superseded, and recorded in the audit, when sync removes the member", async () => {
      prismaMock.voterRecord.findUnique.mockResolvedValue(
        createMockVoterRecord({
          VRCNUM: "VRC_NEW",
          firstName: "New",
          middleInitial: null,
          lastName: "Member",
          houseNum: 10,
          street: "Main St",
          apartment: null,
          city: "Testville",
          state: "NY",
          zipCode: "14604",
        }),
      );
      prismaMock.committeeList.upsert.mockResolvedValue(
        createMockCommitteeListRow({
          id: 301,
          cityTown: "TEST CITY",
          electionDistrict: 1,
        }),
      );
      prismaMock.$queryRaw.mockResolvedValue([]);
      prismaMock.committeeMembership.findMany
        .mockResolvedValueOnce([]) // initial cross-committee snapshot
        .mockResolvedValueOnce(
          selectedRow<ActiveMembershipExitState[]>([
            {
              id: "m-reported",
              voterRecordId: "VRC_OLD",
              exitReportedAt: REPORTED_AT,
              exitReportedById: "leader-1",
              exitReportedKind: "REMOVAL",
            },
          ]),
        ); // existing active memberships in committee
      prismaMock.committeeMembership.findUnique.mockResolvedValue(
        createMockMembership({
          id: "m-reported",
          status: "ACTIVE",
          exitReportedAt: REPORTED_AT,
          exitReportedById: "leader-1",
          exitReportedKind: "REMOVAL",
        }),
      );
      prismaMock.committeeMembership.create.mockResolvedValue(
        createMockMembership({
          id: "m-new",
          voterRecordId: "VRC_NEW",
          committeeListId: 301,
          status: "ACTIVE",
          seatNumber: 1,
        }),
      );

      await applyRosterImport({
        entries: [
          rosterEntry({
            vrcnum: "VRC_NEW",
            cityTown: "TEST CITY",
            name: "New Member",
            address1: "10 Main St",
          }),
        ],
        rejected: [],
      });

      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipExitWrite("m-reported", {
          status: "REMOVED",
          removalNotes: "Removed by bulk import synchronization",
          exitReportedAt: null,
          ...CLEARED_LETTER_FIELDS, // ticket 08: a superseded report takes its letter with it
        }),
      );
      expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          action: "MEMBER_REMOVED",
          metadata: jsonContaining({
            source: "bulk_import_sync",
            supersededExitReport: {
              reportedById: "leader-1",
              reportedAt: REPORTED_AT.toISOString(),
              kind: "REMOVAL",
            },
          }),
        }),
      );
    });
  });

  it("flags duplicate voter assignments across committees and avoids activation", async () => {
    const entries = [
      rosterEntry({
        vrcnum: "VRC_DUP",
        cityTown: "CITY ONE",
        name: "Wrong Name",
      }),
      rosterEntry({
        vrcnum: "VRC_DUP",
        cityTown: "CITY TWO",
        electionDistrict: 2,
        name: "Casey Doe",
      }),
    ];

    prismaMock.voterRecord.findUnique.mockResolvedValue(
      createMockVoterRecord({
        VRCNUM: "VRC_DUP",
        firstName: "Casey",
        middleInitial: null,
        lastName: "Doe",
        houseNum: 123,
        street: "Main St",
        apartment: null,
        city: "Testville",
        state: "NY",
        zipCode: "14604",
      }),
    );

    prismaMock.committeeList.upsert
      .mockResolvedValueOnce(
        createMockCommitteeListRow({
          id: 201,
          cityTown: "CITY ONE",
          electionDistrict: 1,
        }),
      )
      .mockResolvedValueOnce(
        createMockCommitteeListRow({
          id: 202,
          cityTown: "CITY TWO",
          electionDistrict: 2,
        }),
      );

    const {
      applied: { discrepancies },
    } = await applyRosterImport({ entries, rejected: [] });

    expect(prismaMock.committeeList.upsert).toHaveBeenCalledTimes(2);
    expect(getMembershipMock(prismaMock).create).not.toHaveBeenCalled();
    expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
    expect(discrepancies.has("VRC_DUP")).toBe(true);
    expect(
      discrepancies.get("VRC_DUP")?.discrepancies.committeeAssignmentConflict,
    ).toEqual(
      expect.objectContaining({
        existing:
          "Voter appears in multiple committees in the same bulk import",
      }),
    );
    expect(discrepancies.get("VRC_DUP")?.discrepancies.name).toEqual(
      expect.objectContaining({
        incoming: "Wrong Name",
        existing: "Casey Doe",
      }),
    );
  });

  it("preserves single-active-membership invariant: duplicate assignments in same term create discrepancies only and never a second ACTIVE membership", async () => {
    const entries = [
      rosterEntry({
        vrcnum: "VRC_SAME",
        cityTown: "CITY A",
        name: "Same Voter",
        address1: "1 Main St",
      }),
      rosterEntry({
        vrcnum: "VRC_SAME",
        cityTown: "CITY B",
        electionDistrict: 2,
        name: "Same Voter",
        address1: "1 Main St",
      }),
    ];

    prismaMock.voterRecord.findUnique.mockResolvedValue(
      createMockVoterRecord({
        VRCNUM: "VRC_SAME",
        firstName: "Same",
        middleInitial: null,
        lastName: "Voter",
        houseNum: 1,
        street: "Main St",
        apartment: null,
        city: "Testville",
        state: "NY",
        zipCode: "14604",
      }),
    );

    prismaMock.committeeList.upsert
      .mockResolvedValueOnce(
        createMockCommitteeListRow({
          id: 401,
          cityTown: "CITY A",
          electionDistrict: 1,
        }),
      )
      .mockResolvedValueOnce(
        createMockCommitteeListRow({
          id: 402,
          cityTown: "CITY B",
          electionDistrict: 2,
        }),
      );

    const {
      applied: { discrepancies },
    } = await applyRosterImport({ entries, rejected: [] });

    expect(discrepancies.has("VRC_SAME")).toBe(true);
    expect(getMembershipMock(prismaMock).create).not.toHaveBeenCalled();
    expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
    expect(
      discrepancies.get("VRC_SAME")?.discrepancies.committeeAssignmentConflict,
    ).toBeDefined();
  });

  it("flags missing voter records as discrepancies and skips CommitteeMembership creation", async () => {
    const entries = [
      rosterEntry({
        vrcnum: "VRC_MISSING",
        cityTown: "TEST CITY",
        name: "Ghost Voter",
        address1: "999 Nowhere St",
      }),
    ];

    prismaMock.voterRecord.findUnique.mockResolvedValue(null);
    prismaMock.committeeList.upsert.mockResolvedValue(
      createMockCommitteeListRow({
        id: 501,
        cityTown: "TEST CITY",
        electionDistrict: 1,
      }),
    );

    const {
      applied: { discrepancies },
    } = await applyRosterImport({ entries, rejected: [] });

    expect(discrepancies.has("VRC_MISSING")).toBe(true);
    expect(discrepancies.get("VRC_MISSING")?.discrepancies.VRCNUM).toEqual(
      expect.objectContaining({
        incoming: "VRC_MISSING",
        existing: "",
      }),
    );
    expect(getMembershipMock(prismaMock).create).not.toHaveBeenCalled();
    expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("keeps a discrepant present member active while removing a genuinely absent member", async () => {
    const entries = [
      rosterEntry({
        vrcnum: "VRC_PRESENT",
        cityTown: "TEST CITY",
        name: "Wrong Name",
      }),
    ];

    prismaMock.voterRecord.findUnique.mockResolvedValue(
      createMockVoterRecord({
        VRCNUM: "VRC_PRESENT",
        firstName: "Actual",
        middleInitial: null,
        lastName: "Name",
        houseNum: 123,
        street: "Main St",
        apartment: null,
        city: "Testville",
        state: "NY",
        zipCode: "14604",
      }),
    );
    prismaMock.committeeList.findUnique.mockImplementation(() =>
      resolvesTo<{ id: number }>({ id: 601 }),
    );
    prismaMock.committeeList.upsert.mockResolvedValue(
      createMockCommitteeListRow({
        id: 601,
        cityTown: "TEST CITY",
        electionDistrict: 1,
      }),
    );
    prismaMock.$queryRaw.mockResolvedValue([]);
    getMembershipMock(prismaMock).findMany.mockImplementation(
      (args: { where: { committeeListId?: number } }) => {
        const { where } = args;
        if (where.committeeListId === 601) {
          return Promise.resolve([
            { id: "m-present", voterRecordId: "VRC_PRESENT" },
            { id: "m-absent", voterRecordId: "VRC_ABSENT" },
          ] satisfies CommitteeMemberRow[]);
        }
        return Promise.resolve([]);
      },
    );
    prismaMock.committeeMembership.findUnique.mockResolvedValue(
      createMockMembership({ id: "m-absent", status: "ACTIVE" }),
    );

    const { plan, applied } = await applyRosterImport({
      entries,
      rejected: [],
    });

    expect(plan.activations).toEqual([]);
    expect(applied.activations).toEqual([]);
    expect(applied.removals).toEqual([
      {
        membershipId: "m-absent",
        voterRecordId: "VRC_ABSENT",
        committee: {
          cityTown: "TEST CITY",
          legDistrict: 1,
          electionDistrict: 1,
          termId: DEFAULT_ACTIVE_TERM_ID,
        },
      },
    ]);
    expect(applied.counts).toEqual({
      activations: 0,
      removals: 1,
      discrepancies: applied.discrepancies.size,
      skippedActivations: 0,
      unchanged: 0,
    });
    expect(plan.removals).toEqual([
      expect.objectContaining({
        membershipId: "m-absent",
        voterRecordId: "VRC_ABSENT",
      }),
    ]);
    expect(getMembershipMock(prismaMock).update).toHaveBeenCalledTimes(1);
    expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
      expectMembershipExitWrite("m-absent", {
        status: "REMOVED",
        removalReason: "OTHER",
      }),
    );
    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledTimes(1);
    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
      expectAuditLogCreate({
        action: "MEMBER_REMOVED",
        entityType: "CommitteeMembership",
        metadata: jsonContaining({
          source: "bulk_import_sync",
          reason: "not_in_import_file",
        }),
      }),
    );
  });

  it("removes a voter from the old committee before seating them in the new one", async () => {
    const reportedAt = new Date("2026-10-30T15:04:05.678Z");
    const entries = [
      rosterEntry({ vrcnum: "VRC_STAYS", cityTown: "OLD CITY" }),
      rosterEntry({
        vrcnum: "VRC_MOVER",
        cityTown: "NEW CITY",
        electionDistrict: 2,
      }),
    ];
    const oldCommittee = createMockCommitteeListRow({
      id: 101,
      cityTown: "OLD CITY",
      electionDistrict: 1,
    });
    const newCommittee = createMockCommitteeListRow({
      id: 202,
      cityTown: "NEW CITY",
      electionDistrict: 2,
    });

    prismaMock.voterRecord.findUnique.mockImplementation(
      (args: Prisma.VoterRecordFindUniqueArgs) =>
        resolvesTo(
          createMockVoterRecord({
            VRCNUM: args.where.VRCNUM,
            firstName: "John",
            middleInitial: null,
            lastName: "Doe",
            houseNum: 123,
            street: "Main St",
            apartment: null,
            city: "Testville",
            state: "NY",
            zipCode: "14604",
          }),
        ),
    );
    prismaMock.committeeList.findUnique.mockImplementation((args) => {
      const key = (
        args.where as {
          cityTown_legDistrict_electionDistrict_termId: { cityTown: string };
        }
      ).cityTown_legDistrict_electionDistrict_termId;
      return resolvesTo<{ id: number } | null>(
        key.cityTown === "OLD CITY" ? { id: 101 } : { id: 202 },
      );
    });
    prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(oldCommittee);
    prismaMock.committeeList.upsert.mockImplementation((args) =>
      resolvesTo(
        args.where.cityTown_legDistrict_electionDistrict_termId?.cityTown ===
          "OLD CITY"
          ? oldCommittee
          : newCommittee,
      ),
    );
    prismaMock.$queryRaw.mockResolvedValue([]);

    // VRC_MOVER holds an active seat in OLD CITY until the removal pass takes it away;
    // every read of that committee afterwards no longer lists them.
    let moverRemoved = false;
    prismaMock.committeeMembership.findMany.mockImplementation(
      (args?: Prisma.CommitteeMembershipFindManyArgs) => {
        const where = args?.where ?? {};
        if (typeof where.voterRecordId === "object") {
          return resolvesTo<
            { voterRecordId: string; committeeListId: number }[]
          >(
            moverRemoved
              ? []
              : [{ voterRecordId: "VRC_MOVER", committeeListId: 101 }],
          );
        }
        if (typeof where.id === "object") {
          return resolvesTo<CommitteeMemberRow[]>(
            moverRemoved
              ? []
              : [
                  {
                    id: "m-mover-old",
                    voterRecordId: "VRC_MOVER",
                    exitReportedAt: reportedAt,
                    exitReportedById: "leader-1",
                    exitReportedKind: "REMOVAL",
                  },
                ],
          );
        }
        if (where.committeeListId === 101) {
          return resolvesTo<CommitteeMemberRow[]>(
            moverRemoved
              ? [{ id: "m-stays", voterRecordId: "VRC_STAYS" }]
              : [
                  { id: "m-stays", voterRecordId: "VRC_STAYS" },
                  {
                    id: "m-mover-old",
                    voterRecordId: "VRC_MOVER",
                    exitReportedAt: reportedAt,
                    exitReportedById: "leader-1",
                    exitReportedKind: "REMOVAL",
                  },
                ],
          );
        }
        return resolvesTo<CommitteeMemberRow[]>([]);
      },
    );
    prismaMock.committeeMembership.update.mockImplementation(
      (args: Prisma.CommitteeMembershipUpdateArgs) => {
        if (args.where.id === "m-mover-old") moverRemoved = true;
        return resolvesTo(
          createMockMembership({ id: String(args.where.id ?? "") }),
        );
      },
    );
    prismaMock.committeeMembership.findFirst.mockImplementation(
      (args?: Prisma.CommitteeMembershipFindFirstArgs) =>
        resolvesTo(
          args?.where?.voterRecordId === "VRC_MOVER" && !moverRemoved
            ? createMockMembership({
                id: "m-mover-old",
                voterRecordId: "VRC_MOVER",
                committeeListId: 101,
                status: "ACTIVE",
                exitReportedAt: reportedAt,
                exitReportedById: "leader-1",
                exitReportedKind: "REMOVAL",
              })
            : null,
        ),
    );
    prismaMock.committeeMembership.findUnique.mockImplementation(
      (args: Prisma.CommitteeMembershipFindUniqueArgs) => {
        if (args.where.id === "m-mover-old") {
          return resolvesTo(
            createMockMembership({
              id: "m-mover-old",
              status: "ACTIVE",
              exitReportedAt: reportedAt,
              exitReportedById: "leader-1",
              exitReportedKind: "REMOVAL",
            }),
          );
        }
        return resolvesTo(
          args.where.voterRecordId_committeeListId_termId?.voterRecordId ===
            "VRC_STAYS"
            ? createMockMembership({
                id: "m-stays",
                voterRecordId: "VRC_STAYS",
                committeeListId: 101,
                status: "ACTIVE",
                seatNumber: 1,
              })
            : null,
        );
      },
    );
    const createdMoverMembership = {
      ...createMockMembership({
        id: "m-mover-new",
        voterRecordId: "VRC_MOVER",
        committeeListId: 202,
        seatNumber: 1,
      }),
      status: "ACTIVE",
      membershipType: "PETITIONED",
      submissionMetadata: null,
      resignationMethod: null,
      removalReason: null,
    } satisfies CommitteeMembership;
    prismaMock.committeeMembership.create.mockResolvedValue(
      createdMoverMembership,
    );

    const { plan, applied } = await applyRosterImport({
      entries,
      rejected: [],
    });

    expect(plan.discrepancies.has("VRC_MOVER")).toBe(false);
    expect(applied.skippedActivations).toEqual([]);
    expect(applied.removals).toEqual([
      {
        membershipId: "m-mover-old",
        voterRecordId: "VRC_MOVER",
        committee: {
          cityTown: "OLD CITY",
          legDistrict: 1,
          electionDistrict: 1,
          termId: DEFAULT_ACTIVE_TERM_ID,
        },
      },
    ]);
    expect(
      applied.activations.map(({ voterRecordId, committee }) => [
        voterRecordId,
        committee.cityTown,
      ]),
    ).toEqual(expect.arrayContaining([["VRC_MOVER", "NEW CITY"]]));

    // Removal precedes activation inside the destination committee's transaction.
    const removalOrder =
      prismaMock.committeeMembership.update.mock.invocationCallOrder[0]!;
    const activationOrder =
      prismaMock.committeeMembership.create.mock.invocationCallOrder[0]!;
    expect(removalOrder).toBeLessThan(activationOrder);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
    expect(prismaMock.committeeMembership.create).toHaveBeenCalledWith(
      expectMembershipCreate({
        voterRecordId: "VRC_MOVER",
        committeeListId: 202,
      }),
    );
    expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
      expectAuditLogCreate({
        action: "MEMBER_REMOVED",
        entityId: "m-mover-old",
        metadata: jsonContaining({
          supersededExitReport: {
            reportedById: "leader-1",
            reportedAt: reportedAt.toISOString(),
            kind: "REMOVAL",
          },
        }),
      }),
    );
  });

  it("frees a mover's seat so a full committee can seat a newcomer when the source is processed first", async () => {
    // OLD CITY is full (2 of 2 seats). The file keeps VRC_STAYS, adds VRC_NEW, and moves
    // VRC_MOVER to NEW CITY. OLD CITY is planned first, so its transaction must not still
    // count the mover's seat when it seats the newcomer.
    getGovernanceConfigMock.mockResolvedValue(
      createMockGovernanceConfig({ maxSeatsPerLted: 2 }),
    );

    const entries = [
      rosterEntry({ vrcnum: "VRC_STAYS", cityTown: "OLD CITY" }),
      rosterEntry({ vrcnum: "VRC_NEW", cityTown: "OLD CITY" }),
      rosterEntry({
        vrcnum: "VRC_MOVER",
        cityTown: "NEW CITY",
        electionDistrict: 2,
      }),
    ];
    const oldCommittee = createMockCommitteeListRow({
      id: 101,
      cityTown: "OLD CITY",
      electionDistrict: 1,
    });
    const newCommittee = createMockCommitteeListRow({
      id: 202,
      cityTown: "NEW CITY",
      electionDistrict: 2,
    });

    prismaMock.voterRecord.findUnique.mockImplementation(
      (args: Prisma.VoterRecordFindUniqueArgs) =>
        resolvesTo(
          createMockVoterRecord({
            VRCNUM: args.where.VRCNUM,
            firstName: "John",
            middleInitial: null,
            lastName: "Doe",
            houseNum: 123,
            street: "Main St",
            apartment: null,
            city: "Testville",
            state: "NY",
            zipCode: "14604",
          }),
        ),
    );
    prismaMock.committeeList.findUnique.mockImplementation((args) => {
      const key = (
        args.where as {
          cityTown_legDistrict_electionDistrict_termId: { cityTown: string };
        }
      ).cityTown_legDistrict_electionDistrict_termId;
      return resolvesTo<{ id: number } | null>(
        key.cityTown === "OLD CITY" ? { id: 101 } : { id: 202 },
      );
    });
    prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(oldCommittee);
    prismaMock.committeeList.upsert.mockImplementation((args) =>
      resolvesTo(
        args.where.cityTown_legDistrict_electionDistrict_termId?.cityTown ===
          "OLD CITY"
          ? oldCommittee
          : newCommittee,
      ),
    );
    prismaMock.$queryRaw.mockResolvedValue([]);

    // VRC_MOVER occupies seat 2 in OLD CITY until their membership is marked REMOVED.
    let moverRemoved = false;
    prismaMock.committeeMembership.findMany.mockImplementation(
      (args?: Prisma.CommitteeMembershipFindManyArgs) => {
        const where = args?.where ?? {};
        if (typeof where.voterRecordId === "object") {
          return resolvesTo<
            { voterRecordId: string; committeeListId: number }[]
          >(
            moverRemoved
              ? []
              : [{ voterRecordId: "VRC_MOVER", committeeListId: 101 }],
          );
        }
        if (typeof where.id === "object") {
          return resolvesTo<CommitteeMemberRow[]>(
            moverRemoved
              ? []
              : [{ id: "m-mover-old", voterRecordId: "VRC_MOVER" }],
          );
        }
        if (where.committeeListId === 101 && where.seatNumber !== undefined) {
          // The seat allocator's occupied-seat query.
          return resolvesTo<{ seatNumber: number }[]>(
            moverRemoved
              ? [{ seatNumber: 1 }]
              : [{ seatNumber: 1 }, { seatNumber: 2 }],
          );
        }
        if (where.committeeListId === 101) {
          return resolvesTo<CommitteeMemberRow[]>(
            moverRemoved
              ? [{ id: "m-stays", voterRecordId: "VRC_STAYS" }]
              : [
                  { id: "m-stays", voterRecordId: "VRC_STAYS" },
                  { id: "m-mover-old", voterRecordId: "VRC_MOVER" },
                ],
          );
        }
        if (where.committeeListId === 202 && where.seatNumber !== undefined) {
          return resolvesTo<{ seatNumber: number }[]>([]);
        }
        return resolvesTo<CommitteeMemberRow[]>([]);
      },
    );
    prismaMock.committeeMembership.update.mockImplementation(
      (args: Prisma.CommitteeMembershipUpdateArgs) => {
        if (args.where.id === "m-mover-old" && args.data.status === "REMOVED") {
          moverRemoved = true;
        }
        return resolvesTo(
          createMockMembership({ id: String(args.where.id ?? "") }),
        );
      },
    );
    prismaMock.committeeMembership.findFirst.mockImplementation(
      (args?: Prisma.CommitteeMembershipFindFirstArgs) =>
        resolvesTo(
          args?.where?.voterRecordId === "VRC_MOVER" && !moverRemoved
            ? createMockMembership({
                id: "m-mover-old",
                voterRecordId: "VRC_MOVER",
                committeeListId: 101,
                status: "ACTIVE",
                seatNumber: 2,
              })
            : null,
        ),
    );
    prismaMock.committeeMembership.findUnique.mockImplementation(
      (args: Prisma.CommitteeMembershipFindUniqueArgs) => {
        if (args.where.id === "m-mover-old") {
          return resolvesTo(
            createMockMembership({ id: "m-mover-old", status: "ACTIVE" }),
          );
        }
        return resolvesTo(
          args.where.voterRecordId_committeeListId_termId?.voterRecordId ===
            "VRC_STAYS"
            ? createMockMembership({
                id: "m-stays",
                voterRecordId: "VRC_STAYS",
                committeeListId: 101,
                status: "ACTIVE",
                seatNumber: 1,
              })
            : null,
        );
      },
    );
    prismaMock.committeeMembership.create.mockImplementation(
      (args: Prisma.CommitteeMembershipCreateArgs) =>
        resolvesTo({
          ...createMockMembership({
            id: `m-${args.data.voterRecordId}-new`,
            voterRecordId: args.data.voterRecordId,
            committeeListId: args.data.committeeListId,
            seatNumber: args.data.seatNumber ?? null,
          }),
          status: "ACTIVE",
          membershipType: "PETITIONED",
          submissionMetadata: null,
          resignationMethod: null,
          removalReason: null,
        } satisfies CommitteeMembership),
    );

    const result = applyRosterImport({ entries, rejected: [] });
    await expect(result).resolves.toBeDefined();
    const { applied } = await result;

    expect(prismaMock.committeeMembership.create).toHaveBeenCalledWith(
      expectMembershipCreate({
        voterRecordId: "VRC_NEW",
        committeeListId: 101,
      }),
    );
    expect(prismaMock.committeeMembership.create).toHaveBeenCalledWith(
      expectMembershipCreate({
        voterRecordId: "VRC_MOVER",
        committeeListId: 202,
      }),
    );
    expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
      expectMembershipExitWrite("m-mover-old", { status: "REMOVED" }),
    );
    expect(applied.skippedActivations).toEqual([]);
    // VRC_STAYS is already ACTIVE in OLD CITY: left as they are, not re-activated.
    expect(applied.counts.activations).toBe(2);
    expect(applied.counts.unchanged).toBe(1);
    expect(applied.counts.removals).toBe(1);
  });

  it("frees a stale seat in a full destination so a mover can be seated when the source is processed first", async () => {
    // NEW CITY is full (2 of 2 seats: VRC_X and VRC_STALE). The file keeps VRC_X, drops
    // VRC_STALE, and moves VRC_MOVER in from OLD CITY. OLD CITY is planned first, so its
    // transaction performs the whole move and must not seat the mover in NEW CITY while
    // the stale member still holds a seat there.
    getGovernanceConfigMock.mockResolvedValue(
      createMockGovernanceConfig({ maxSeatsPerLted: 2 }),
    );

    const entries = [
      rosterEntry({ vrcnum: "VRC_STAYS_OLD", cityTown: "OLD CITY" }),
      rosterEntry({
        vrcnum: "VRC_X",
        cityTown: "NEW CITY",
        electionDistrict: 2,
      }),
      rosterEntry({
        vrcnum: "VRC_MOVER",
        cityTown: "NEW CITY",
        electionDistrict: 2,
      }),
    ];
    const oldCommittee = createMockCommitteeListRow({
      id: 101,
      cityTown: "OLD CITY",
      electionDistrict: 1,
    });
    const newCommittee = createMockCommitteeListRow({
      id: 202,
      cityTown: "NEW CITY",
      electionDistrict: 2,
    });

    prismaMock.voterRecord.findUnique.mockImplementation(
      (args: Prisma.VoterRecordFindUniqueArgs) =>
        resolvesTo(
          createMockVoterRecord({
            VRCNUM: args.where.VRCNUM,
            firstName: "John",
            middleInitial: null,
            lastName: "Doe",
            houseNum: 123,
            street: "Main St",
            apartment: null,
            city: "Testville",
            state: "NY",
            zipCode: "14604",
          }),
        ),
    );
    prismaMock.committeeList.findUnique.mockImplementation((args) => {
      const key = (
        args.where as {
          cityTown_legDistrict_electionDistrict_termId: { cityTown: string };
        }
      ).cityTown_legDistrict_electionDistrict_termId;
      return resolvesTo<{ id: number } | null>(
        key.cityTown === "OLD CITY" ? { id: 101 } : { id: 202 },
      );
    });
    prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(oldCommittee);
    prismaMock.committeeList.upsert.mockImplementation((args) =>
      resolvesTo(
        args.where.cityTown_legDistrict_electionDistrict_termId?.cityTown ===
          "OLD CITY"
          ? oldCommittee
          : newCommittee,
      ),
    );
    prismaMock.$queryRaw.mockResolvedValue([]);

    // VRC_MOVER occupies seat 1 in OLD CITY and VRC_STALE seat 2 in NEW CITY until each
    // membership is marked REMOVED.
    let moverRemoved = false;
    let staleRemoved = false;
    prismaMock.committeeMembership.findMany.mockImplementation(
      (args?: Prisma.CommitteeMembershipFindManyArgs) => {
        const where = args?.where ?? {};
        if (typeof where.voterRecordId === "object") {
          // The planner's active-membership lookup for every voter in the file.
          return resolvesTo<
            { voterRecordId: string; committeeListId: number }[]
          >([
            { voterRecordId: "VRC_STAYS_OLD", committeeListId: 101 },
            { voterRecordId: "VRC_X", committeeListId: 202 },
            ...(moverRemoved
              ? []
              : [{ voterRecordId: "VRC_MOVER", committeeListId: 101 }]),
          ]);
        }
        if (typeof where.id === "object") {
          return resolvesTo<CommitteeMemberRow[]>(
            moverRemoved
              ? []
              : [{ id: "m-mover-old", voterRecordId: "VRC_MOVER" }],
          );
        }
        if (where.committeeListId === 101 && where.seatNumber !== undefined) {
          // The seat allocator's occupied-seat query.
          return resolvesTo<{ seatNumber: number }[]>(
            moverRemoved
              ? [{ seatNumber: 2 }]
              : [{ seatNumber: 1 }, { seatNumber: 2 }],
          );
        }
        if (where.committeeListId === 101) {
          return resolvesTo<CommitteeMemberRow[]>(
            moverRemoved
              ? [{ id: "m-stays-old", voterRecordId: "VRC_STAYS_OLD" }]
              : [
                  { id: "m-mover-old", voterRecordId: "VRC_MOVER" },
                  { id: "m-stays-old", voterRecordId: "VRC_STAYS_OLD" },
                ],
          );
        }
        if (where.committeeListId === 202 && where.seatNumber !== undefined) {
          return resolvesTo<{ seatNumber: number }[]>(
            staleRemoved
              ? [{ seatNumber: 1 }]
              : [{ seatNumber: 1 }, { seatNumber: 2 }],
          );
        }
        if (where.committeeListId === 202) {
          return resolvesTo<CommitteeMemberRow[]>(
            staleRemoved
              ? [{ id: "m-x", voterRecordId: "VRC_X" }]
              : [
                  { id: "m-x", voterRecordId: "VRC_X" },
                  { id: "m-stale", voterRecordId: "VRC_STALE" },
                ],
          );
        }
        return resolvesTo<CommitteeMemberRow[]>([]);
      },
    );
    prismaMock.committeeMembership.update.mockImplementation(
      (args: Prisma.CommitteeMembershipUpdateArgs) => {
        if (args.data.status === "REMOVED") {
          if (args.where.id === "m-mover-old") moverRemoved = true;
          if (args.where.id === "m-stale") staleRemoved = true;
        }
        return resolvesTo(
          createMockMembership({ id: String(args.where.id ?? "") }),
        );
      },
    );
    prismaMock.committeeMembership.findFirst.mockImplementation(
      (args?: Prisma.CommitteeMembershipFindFirstArgs) =>
        resolvesTo(
          args?.where?.voterRecordId === "VRC_MOVER" && !moverRemoved
            ? createMockMembership({
                id: "m-mover-old",
                voterRecordId: "VRC_MOVER",
                committeeListId: 101,
                status: "ACTIVE",
                seatNumber: 1,
              })
            : null,
        ),
    );
    prismaMock.committeeMembership.findUnique.mockImplementation(
      (args: Prisma.CommitteeMembershipFindUniqueArgs) => {
        if (args.where.id === "m-mover-old" || args.where.id === "m-stale") {
          return resolvesTo(
            createMockMembership({ id: args.where.id, status: "ACTIVE" }),
          );
        }
        const key = args.where.voterRecordId_committeeListId_termId;
        if (key?.voterRecordId === "VRC_STAYS_OLD") {
          return resolvesTo(
            createMockMembership({
              id: "m-stays-old",
              voterRecordId: "VRC_STAYS_OLD",
              committeeListId: 101,
              status: "ACTIVE",
              seatNumber: 2,
            }),
          );
        }
        if (key?.voterRecordId === "VRC_X") {
          return resolvesTo(
            createMockMembership({
              id: "m-x",
              voterRecordId: "VRC_X",
              committeeListId: 202,
              status: "ACTIVE",
              seatNumber: 1,
            }),
          );
        }
        return resolvesTo(null);
      },
    );
    prismaMock.committeeMembership.create.mockImplementation(
      (args: Prisma.CommitteeMembershipCreateArgs) =>
        resolvesTo({
          ...createMockMembership({
            id: `m-${args.data.voterRecordId}-new`,
            voterRecordId: args.data.voterRecordId,
            committeeListId: args.data.committeeListId,
            seatNumber: args.data.seatNumber ?? null,
          }),
          status: "ACTIVE",
          membershipType: "PETITIONED",
          submissionMetadata: null,
          resignationMethod: null,
          removalReason: null,
        } satisfies CommitteeMembership),
    );

    const result = applyRosterImport({ entries, rejected: [] });
    await expect(result).resolves.toBeDefined();
    const { applied } = await result;

    expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
      expectMembershipExitWrite("m-stale", { status: "REMOVED" }),
    );
    expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
      expectMembershipExitWrite("m-mover-old", { status: "REMOVED" }),
    );
    expect(prismaMock.committeeMembership.create).toHaveBeenCalledWith(
      expectMembershipCreate({
        voterRecordId: "VRC_MOVER",
        committeeListId: 202,
      }),
    );
    expect(applied.skippedActivations).toEqual([]);
    expect(applied.counts.removals).toBe(2);
  });

  it("logs MEMBER_REMOVED when sync removes an active member not present in import", async () => {
    const entries = [
      rosterEntry({
        vrcnum: "VRC_NEW",
        cityTown: "TEST CITY",
        name: "New Member",
        address1: "10 Main St",
      }),
    ];

    prismaMock.voterRecord.findUnique.mockResolvedValue(
      createMockVoterRecord({
        VRCNUM: "VRC_NEW",
        firstName: "New",
        middleInitial: null,
        lastName: "Member",
        houseNum: 10,
        street: "Main St",
        apartment: null,
        city: "Testville",
        state: "NY",
        zipCode: "14604",
      }),
    );

    prismaMock.committeeList.upsert.mockResolvedValue(
      createMockCommitteeListRow({
        id: 301,
        cityTown: "TEST CITY",
        electionDistrict: 1,
      }),
    );
    prismaMock.$queryRaw.mockResolvedValue([]);

    getMembershipMock(prismaMock)
      .findMany.mockResolvedValueOnce([]) // initial cross-committee snapshot
      .mockResolvedValueOnce([
        { id: "m-to-remove", voterRecordId: "VRC_OLD" },
      ] satisfies CommitteeMemberRow[]); // existing active memberships in committee
    getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
    prismaMock.committeeMembership.findUnique.mockResolvedValue(
      createMockMembership({ id: "m-to-remove", status: "ACTIVE" }),
    );
    getMembershipMock(prismaMock).create.mockResolvedValue(
      createMockMembership({
        id: "m-new",
        voterRecordId: "VRC_NEW",
        committeeListId: 301,
        status: "ACTIVE",
        seatNumber: 1,
      }),
    );

    await applyRosterImport({ entries, rejected: [] });

    expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
      expectMembershipExitWrite("m-to-remove", {
        status: "REMOVED",
        removalReason: "OTHER",
        // The removed member's seat is freed for whoever the file seats next.
        seatNumber: null,
      }),
    );
    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
      expectAuditLogCreate({
        action: "MEMBER_REMOVED",
        entityType: "CommitteeMembership",
        metadata: jsonContaining({
          source: "bulk_import_sync",
          reason: "not_in_import_file",
        }),
      }),
    );
  });

  it("rolls back committee sync when audit write fails", async () => {
    const entries = [
      rosterEntry({
        vrcnum: "VRC_NEW",
        cityTown: "TEST CITY",
        name: "New Member",
        address1: "10 Main St",
      }),
    ];

    prismaMock.voterRecord.findUnique.mockResolvedValue(
      createMockVoterRecord({
        VRCNUM: "VRC_NEW",
        firstName: "New",
        middleInitial: null,
        lastName: "Member",
        houseNum: 10,
        street: "Main St",
        apartment: null,
        city: "Testville",
        state: "NY",
        zipCode: "14604",
      }),
    );

    prismaMock.committeeList.upsert.mockResolvedValue(
      createMockCommitteeListRow({
        id: 301,
        cityTown: "TEST CITY",
        electionDistrict: 1,
      }),
    );
    prismaMock.$queryRaw.mockResolvedValue([]);

    getMembershipMock(prismaMock)
      .findMany.mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: "m-to-remove", voterRecordId: "VRC_OLD" },
      ] satisfies CommitteeMemberRow[]);
    getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
    prismaMock.committeeMembership.findUnique.mockResolvedValue(
      createMockMembership({ id: "m-to-remove", status: "ACTIVE" }),
    );
    getMembershipMock(prismaMock).create.mockResolvedValue(
      createMockMembership({
        id: "m-new",
        voterRecordId: "VRC_NEW",
        committeeListId: 301,
        status: "ACTIVE",
        seatNumber: 1,
      }),
    );
    getAuditLogMock(prismaMock).create.mockRejectedValue(
      new Error("Audit write failed"),
    );

    await expect(applyRosterImport({ entries, rejected: [] })).rejects.toThrow(
      "Audit write failed",
    );
    expect(prismaMock.$transaction).toHaveBeenCalled();
  });

  it("commits earlier committees and aborts the batch when a later committee's audit fails", async () => {
    // Two committees, each processed in its own per-committee transaction.
    // The first committee's audit succeeds (committed); the second's audit
    // fails, so its transaction rolls back and the batch aborts — proving the
    // rollback scope is per-committee, not the whole import.
    const entries = [
      rosterEntry({
        vrcnum: "VRC_A",
        cityTown: "ALPHA CITY",
        name: "Alpha Member",
        address1: "10 Main St",
      }),
      rosterEntry({
        vrcnum: "VRC_B",
        cityTown: "BETA CITY",
        name: "Beta Member",
        address1: "20 Oak St",
      }),
    ];

    prismaMock.voterRecord.findUnique.mockImplementation((args) => {
      const vrcnum = (args?.where as { VRCNUM?: string })?.VRCNUM;
      if (vrcnum === "VRC_A") {
        return resolvesTo(
          createMockVoterRecord({
            VRCNUM: "VRC_A",
            firstName: "Alpha",
            middleInitial: null,
            lastName: "Member",
            houseNum: 10,
            street: "Main St",
            apartment: null,
            city: "Testville",
            state: "NY",
            zipCode: "14604",
          }),
        );
      }
      return resolvesTo(
        createMockVoterRecord({
          VRCNUM: "VRC_B",
          firstName: "Beta",
          middleInitial: null,
          lastName: "Member",
          houseNum: 20,
          street: "Oak St",
          apartment: null,
          city: "Testville",
          state: "NY",
          zipCode: "14604",
        }),
      );
    });

    prismaMock.committeeList.upsert.mockImplementation((args) => {
      const cityTown = (
        args.where as {
          cityTown_legDistrict_electionDistrict_termId: { cityTown: string };
        }
      ).cityTown_legDistrict_electionDistrict_termId.cityTown;
      return resolvesTo(
        createMockCommitteeListRow({
          id: cityTown === "ALPHA CITY" ? 401 : 402,
          cityTown,
        }),
      );
    });
    prismaMock.$queryRaw.mockResolvedValue([]);

    getMembershipMock(prismaMock).findMany.mockResolvedValue([]);
    getMembershipMock(prismaMock).findUnique.mockResolvedValue(null);
    getMembershipMock(prismaMock).create.mockResolvedValue(
      createMockMembership({
        id: "m-new",
        status: "ACTIVE",
        seatNumber: 1,
      }),
    );

    // First committee's activation audit succeeds; the second one fails.
    getAuditLogMock(prismaMock)
      .create.mockResolvedValueOnce({})
      .mockRejectedValue(new Error("Audit write failed"));

    await expect(applyRosterImport({ entries, rejected: [] })).rejects.toThrow(
      "Audit write failed",
    );

    // Both committees entered a transaction and attempted their membership
    // write: the first committed, the second aborted on the audit failure.
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
    expect(getMembershipMock(prismaMock).create).toHaveBeenCalledTimes(2);
    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledTimes(2);
  });

  it("aborts the import when an activation fails for a reason other than active elsewhere", async () => {
    useMatchingVoterRecords();
    useCommitteeTable([{ id: OLD_CITY_ID, cityTown: "OLD CITY" }]);
    useMembershipTable([], {
      refuseCreate: () => new Error("Seat write failed"),
    });

    await expect(
      applyRosterImport({
        entries: [rosterEntry({ vrcnum: "VRC_NEW", cityTown: "OLD CITY" })],
        rejected: [],
      }),
    ).rejects.toThrow("Seat write failed");
  });

  it("creates a brand-new committee whose only row is discrepant", async () => {
    useMatchingVoterRecords();
    useCommitteeTable([]);
    useMembershipTable([]);

    const { applied } = await applyRosterImport({
      entries: [
        rosterEntry({
          vrcnum: "VRC_MISMATCH",
          cityTown: "NEW CITY",
          electionDistrict: 2,
          name: "Someone Else",
        }),
      ],
      rejected: [],
    });

    expect(applied.activations).toEqual([]);
    expect(applied.discrepancies.has("VRC_MISMATCH")).toBe(true);
    const newCityKey = {
      cityTown: "NEW CITY",
      legDistrict: 1,
      electionDistrict: 2,
      termId: DEFAULT_ACTIVE_TERM_ID,
    };
    expect(prismaMock.committeeList.upsert).toHaveBeenCalledWith({
      where: { cityTown_legDistrict_electionDistrict_termId: newCityKey },
      create: newCityKey,
      update: newCityKey,
    });
  });

  describe("a planned move between two committees in the file", () => {
    // VRC_MOVER holds seat 2 in OLD CITY; the file lists them in NEW CITY instead.
    const moverInOldCity = {
      id: "m-mover-old",
      voterRecordId: "VRC_MOVER",
      committeeListId: OLD_CITY_ID,
      status: "ACTIVE",
      membershipType: "PETITIONED",
      seatNumber: 2,
    } satisfies Partial<CommitteeMembership>;
    const staysInOldCity = {
      id: "m-stays",
      voterRecordId: "VRC_STAYS",
      committeeListId: OLD_CITY_ID,
      status: "ACTIVE",
      membershipType: "PETITIONED",
      seatNumber: 1,
    } satisfies Partial<CommitteeMembership>;
    // The destination is listed first, so its transaction runs before the source's.
    const destinationFirstEntries = () => [
      rosterEntry({
        vrcnum: "VRC_MOVER",
        cityTown: "NEW CITY",
        electionDistrict: 2,
      }),
      rosterEntry({ vrcnum: "VRC_STAYS", cityTown: "OLD CITY" }),
    ];

    beforeEach(() => {
      useMatchingVoterRecords();
      useCommitteeTable([
        { id: OLD_CITY_ID, cityTown: "OLD CITY", electionDistrict: 1 },
        { id: NEW_CITY_ID, cityTown: "NEW CITY", electionDistrict: 2 },
      ]);
    });

    it("moves the voter once when the destination is processed first", async () => {
      const table = useMembershipTable([moverInOldCity, staysInOldCity]);

      const { plan, applied } = await applyRosterImport({
        entries: destinationFirstEntries(),
        rejected: [],
      });

      expect(plan.committees.map(({ committee }) => committee.cityTown)).toEqual(
        ["NEW CITY", "OLD CITY"],
      );
      // Moved, not double-seated and not left behind.
      expect(table.activeSeats()).toEqual([
        ["VRC_MOVER", NEW_CITY_ID],
        ["VRC_STAYS", OLD_CITY_ID],
      ]);
      expect(table.row("m-mover-old")).toMatchObject({
        status: "REMOVED",
        seatNumber: null,
        removalReason: "OTHER",
      });
      expect(applied.skippedActivations).toEqual([]);
      expect(applied.discrepancies.size).toBe(0);
      expect(applied.removals).toEqual([
        {
          membershipId: "m-mover-old",
          voterRecordId: "VRC_MOVER",
          committee: oldCityIdentity,
        },
      ]);
      expect(applied.activations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            voterRecordId: "VRC_MOVER",
            committee: newCityIdentity,
          }),
        ]),
      );
      // The destination's transaction locked both committees and did the move; the
      // source's transaction then had nothing of the move left to touch.
      expect(table.locksByTransaction).toEqual([
        [OLD_CITY_ID, NEW_CITY_ID],
        [OLD_CITY_ID],
      ]);
      const removedAudits = getAuditLogMock(prismaMock).create.mock.calls.filter(
        ([args]) => (args as { data: { action: string } }).data.action ===
          "MEMBER_REMOVED",
      );
      expect(removedAudits).toHaveLength(1);
    });

    it("leaves the voter in the source, and does not retry the move, when moving them hits a live conflict", async () => {
      // Between planning and applying, something seated VRC_MOVER where the
      // one-active-per-term index now refuses the destination seat.
      const table = useMembershipTable([moverInOldCity, staysInOldCity], {
        refuseCreate: (data) =>
          data.voterRecordId === "VRC_MOVER"
            ? activeMembershipPerTermConflict()
            : null,
      });

      const { applied } = await applyRosterImport({
        entries: destinationFirstEntries(),
        rejected: [],
      });

      // The destination's rolled-back attempt restored the source seat, and the source's
      // transaction left it alone rather than performing the move again.
      expect(table.activeSeats()).toEqual([
        ["VRC_MOVER", OLD_CITY_ID],
        ["VRC_STAYS", OLD_CITY_ID],
      ]);
      expect(table.row("m-mover-old")).toMatchObject({
        status: "ACTIVE",
        seatNumber: 2,
      });
      expect(applied.removals).toEqual([]);
      expect(applied.skippedActivations).toEqual([
        {
          voterRecordId: "VRC_MOVER",
          committee: newCityIdentity,
          membershipType: "PETITIONED",
          reason: "active-elsewhere",
        },
      ]);
      expect(
        applied.discrepancies.get("VRC_MOVER")?.discrepancies
          .alreadyActiveInAnotherCommittee,
      ).toBeDefined();
      // Destination (rolled back), destination retry, source: the move ran once.
      expect(prismaMock.$transaction).toHaveBeenCalledTimes(3);
      expect(getMembershipMock(prismaMock).create).toHaveBeenCalledTimes(1);
    });

    it("seats the mover in an existing destination, removing its stale member, when the source is processed first", async () => {
      const table = useMembershipTable([
        { ...moverInOldCity, seatNumber: 1 },
        {
          id: "m-keeps",
          voterRecordId: "VRC_KEEPS",
          committeeListId: NEW_CITY_ID,
          status: "ACTIVE",
          membershipType: "PETITIONED",
          seatNumber: 1,
        },
        {
          id: "m-stale",
          voterRecordId: "VRC_STALE",
          committeeListId: NEW_CITY_ID,
          status: "ACTIVE",
          membershipType: "PETITIONED",
          seatNumber: 2,
        },
      ]);

      const { applied } = await applyRosterImport({
        entries: [
          rosterEntry({ vrcnum: "VRC_STAYS", cityTown: "OLD CITY" }),
          rosterEntry({
            vrcnum: "VRC_KEEPS",
            cityTown: "NEW CITY",
            electionDistrict: 2,
          }),
          rosterEntry({
            vrcnum: "VRC_MOVER",
            cityTown: "NEW CITY",
            electionDistrict: 2,
          }),
        ],
        rejected: [],
      });

      expect(table.activeSeats()).toEqual([
        ["VRC_KEEPS", NEW_CITY_ID],
        ["VRC_MOVER", NEW_CITY_ID],
        ["VRC_STAYS", OLD_CITY_ID],
      ]);
      expect(table.row("m-stale")).toMatchObject({
        status: "REMOVED",
        seatNumber: null,
      });
      expect(table.row("m-keeps")).toMatchObject({
        status: "ACTIVE",
        seatNumber: 1,
      });
      expect(
        applied.removals.map(({ membershipId }) => membershipId).sort(),
      ).toEqual(["m-mover-old", "m-stale"]);
      expect(applied.skippedActivations).toEqual([]);

      // The source's transaction opened the destination and its seats itself.
      const newCityKey = {
        cityTown: "NEW CITY",
        legDistrict: 1,
        electionDistrict: 2,
        termId: DEFAULT_ACTIVE_TERM_ID,
      };
      expect(prismaMock.committeeList.upsert).toHaveBeenCalledWith({
        where: { cityTown_legDistrict_electionDistrict_termId: newCityKey },
        create: newCityKey,
        update: {},
      });
      const seatOptions = { tx: prismaMock, maxSeats: 4 };
      expect(ensureSeatsExistMock.mock.calls).toEqual([
        [OLD_CITY_ID, DEFAULT_ACTIVE_TERM_ID, seatOptions],
        [NEW_CITY_ID, DEFAULT_ACTIVE_TERM_ID, seatOptions],
        [NEW_CITY_ID, DEFAULT_ACTIVE_TERM_ID, seatOptions],
      ]);
    });

    it("locks a destination created by the source's transaction", async () => {
      useCommitteeTable([
        { id: OLD_CITY_ID, cityTown: "OLD CITY", electionDistrict: 1 },
      ]);
      const table = useMembershipTable([moverInOldCity, staysInOldCity]);

      await applyRosterImport({
        entries: [
          rosterEntry({ vrcnum: "VRC_STAYS", cityTown: "OLD CITY" }),
          rosterEntry({
            vrcnum: "VRC_MOVER",
            cityTown: "NEW CITY",
            electionDistrict: 2,
          }),
        ],
        rejected: [],
      });

      // NEW CITY did not exist at planning, so the source's transaction creates it (id
      // 900) and must lock it before seating the mover there.
      expect(table.activeSeats()).toEqual([
        ["VRC_MOVER", 900],
        ["VRC_STAYS", OLD_CITY_ID],
      ]);
      expect(table.locksByTransaction[0]).toEqual([OLD_CITY_ID, 900]);
    });
  });
});
