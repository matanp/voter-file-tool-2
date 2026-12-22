/**
 * Tests for POST /api/admin/bulkLoadCommittees.
 *
 * The Admin names the format and the file and says whether to write: a dry run returns
 * the plan and touches nothing, `dryRun: false` applies it. Planning and applying are
 * mocked here; their behaviour is covered by the importer's own tests.
 */
import * as fs from "fs";
import { POST } from "~/app/api/admin/bulkLoadCommittees/route";
import {
  Prisma,
  type CommitteeList,
  PrivilegeLevel,
  type MembershipType,
  type VoterRecord,
} from "@prisma/client";
import { NoActiveTermError } from "@voter-file-tool/shared-prisma";
import {
  bulkLoadCommitteesErrorSchema,
  bulkLoadCommitteesResponseSchema,
  voterRecordSchema,
} from "@voter-file-tool/shared-validators";
import {
  authenticateAsAdmin,
  createMockRequest,
  createMockVoterRecord,
  createAuthTestSuite,
  objectContainingMatcher,
  parseJsonResponseWith,
  selectedRow,
  type AuthTestConfig,
} from "../../utils/testUtils";
import {
  mockAuthSession,
  mockHasPrivilege,
  prismaMock,
} from "../../utils/mocks";
import { DEFAULT_ACTIVE_TERM_ID } from "../../utils/testUtils";
import * as committeeValidation from "~/app/api/lib/committeeValidation";
import type * as CommitteeValidationModule from "~/app/api/lib/committeeValidation";
import { RosterCapacityError } from "~/app/api/admin/bulkLoadCommittees/bulkLoadUtils";
import type * as BulkLoadUtilsModule from "~/app/api/admin/bulkLoadCommittees/bulkLoadUtils";
import type {
  AppliedSummary,
  ApplyRosterImportResult,
  ImportPlan,
  PlannedRemoval,
} from "~/app/api/admin/bulkLoadCommittees/bulkLoadUtils";
import type * as RosterFormatsModule from "~/app/api/admin/bulkLoadCommittees/rosterFormats";
import { RosterFormatError } from "~/app/api/admin/bulkLoadCommittees/rosterFormats/errors";
import type { DiscrepanciesAndCommittee } from "~/app/api/lib/utils";

jest.mock("fs", () => ({
  ...jest.requireActual<typeof fs>("fs"),
  existsSync: jest.fn(),
  readFileSync: jest.fn(),
}));

jest.mock("~/app/api/lib/committeeValidation", () => {
  const actual = jest.requireActual<typeof CommitteeValidationModule>(
    "~/app/api/lib/committeeValidation",
  );
  return { ...actual, getActiveTermId: jest.fn() };
});

const parseWithFormatMock = jest.fn();
jest.mock("~/app/api/admin/bulkLoadCommittees/rosterFormats", () => {
  const actual = jest.requireActual<typeof RosterFormatsModule>(
    "~/app/api/admin/bulkLoadCommittees/rosterFormats",
  );
  return {
    ...actual,
    parseWithFormat: (...args: unknown[]): unknown =>
      parseWithFormatMock(...args),
  };
});

const planRosterImportMock = jest.fn();
const applyRosterImportMock = jest.fn();
jest.mock("~/app/api/admin/bulkLoadCommittees/bulkLoadUtils", () => ({
  // The real class, so the route's `instanceof` check sees what the importer throws.
  RosterCapacityError: jest.requireActual<typeof BulkLoadUtilsModule>(
    "~/app/api/admin/bulkLoadCommittees/bulkLoadUtils",
  ).RosterCapacityError,
  planRosterImport: (...args: unknown[]): unknown =>
    planRosterImportMock(...args),
  applyRosterImport: (...args: unknown[]): unknown =>
    applyRosterImportMock(...args),
}));

const existsSyncMock = jest.mocked(fs.existsSync);
const readFileSyncMock = jest.mocked(fs.readFileSync);
const getActiveTermIdMock = jest.mocked(committeeValidation.getActiveTermId);

/**
 * `prisma.voterRecord.findMany` hands back whole rows — every column present, absent
 * values null — and the response schema names them all, so a fixture that fills only the
 * interesting columns would not parse. The rest are spelled out from the schema itself.
 */
const voterRecordRow = (overrides: Partial<VoterRecord> = {}): VoterRecord => {
  const allColumnsNull = Object.fromEntries(
    Object.keys(voterRecordSchema.shape).map((column) => [column, null]),
  );
  return {
    ...allColumnsNull,
    ...createMockVoterRecord(overrides),
  } as VoterRecord;
};

const CURRENT_FORMAT = "boe-elected-list";
const ARCHIVED_FORMAT = "committee-export-xlsx";
const FILE_NAME = "Elected County Committee List.csv";

const importRequest = (overrides: Record<string, unknown> = {}) =>
  createMockRequest({
    format: CURRENT_FORMAT,
    fileName: FILE_NAME,
    ...overrides,
  });

/** What planning or applying reports back: the plan, as data. */
const importPlan = (overrides: Partial<ImportPlan> = {}): ImportPlan => {
  const discrepancies: ImportPlan["discrepancies"] =
    overrides.discrepancies ?? new Map<string, DiscrepanciesAndCommittee>();
  const removals = overrides.removals ?? [];
  const rejectedRows = overrides.rejectedRows ?? [];
  return {
    term: { id: DEFAULT_ACTIVE_TERM_ID, label: "2024–2026" },
    maxSeatsPerLted: 4,
    committees: [],
    activations: [],
    unchanged: [],
    capacityFailures: [],
    ...overrides,
    removals,
    discrepancies,
    rejectedRows,
    counts: overrides.counts ?? {
      entries: 3,
      matchedVoters: 3,
      activations: 2,
      unchanged: 0,
      removals: removals.length,
      discrepancies: discrepancies.size,
      rejectedRows: rejectedRows.length,
    },
  };
};

/**
 * What applying reports back: the plan it computed, plus a summary of the writes that
 * completed. By default every planned activation happened and nothing else did.
 */
const appliedImport = (
  planOverrides: Partial<ImportPlan> = {},
  appliedOverrides: Partial<AppliedSummary> = {},
): ApplyRosterImportResult => {
  const plan = importPlan(planOverrides);
  const activations = appliedOverrides.activations ?? [];
  const removals = appliedOverrides.removals ?? [];
  const skippedActivations = appliedOverrides.skippedActivations ?? [];
  const unchanged = appliedOverrides.unchanged ?? [];
  const discrepancies = appliedOverrides.discrepancies ?? plan.discrepancies;
  return {
    plan,
    applied: {
      activations,
      removals,
      skippedActivations,
      unchanged,
      discrepancies,
      counts: {
        activations: activations.length,
        removals: removals.length,
        discrepancies: discrepancies.size,
        skippedActivations: skippedActivations.length,
        unchanged: unchanged.length,
      },
    },
  };
};

const plannedRemoval = (voterRecordId: string): PlannedRemoval => ({
  membershipId: `membership-${voterRecordId}`,
  voterRecordId,
  name: "Pat Q Sample",
  committee: {
    cityTown: "ROCHESTER",
    legDistrict: 1,
    electionDistrict: 1,
    termId: DEFAULT_ACTIVE_TERM_ID,
  },
});

const createDiscrepancyEntry = (
  VRCNUM: string,
  committee: {
    cityTown: string;
    legDistrict: number;
    electionDistrict: number;
  },
  incomingMembershipType: MembershipType | null = "PETITIONED",
): DiscrepanciesAndCommittee => ({
  discrepancies: { name: { incoming: "New Name", existing: "Old Name" } },
  incomingMembershipType,
  committee: {
    id: 0,
    cityTown: committee.cityTown,
    legDistrict: committee.legDistrict,
    electionDistrict: committee.electionDistrict,
    termId: DEFAULT_ACTIVE_TERM_ID,
    ltedWeight: null,
  },
});

/** The route ignores what createMany returns beyond that it ran. */
const createdDiscrepancies = { count: 1 };

/**
 * Plan discrepancies name a committee only by its compound identity; the route
 * resolves the real ids from this term-wide lookup before writing.
 */
const termCommittees = [
  selectedRow<
    Pick<CommitteeList, "id" | "cityTown" | "legDistrict" | "electionDistrict">
  >({
    id: 11,
    cityTown: "ROCHESTER",
    legDistrict: 1,
    electionDistrict: 1,
  }),
  selectedRow<
    Pick<CommitteeList, "id" | "cityTown" | "legDistrict" | "electionDistrict">
  >({
    id: 12,
    cityTown: "ROCHESTER",
    legDistrict: 1,
    electionDistrict: 2,
  }),
];

const authenticateAdmin = () => authenticateAsAdmin("1");

describe("/api/admin/bulkLoadCommittees", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.VERCEL;

    getActiveTermIdMock.mockResolvedValue(DEFAULT_ACTIVE_TERM_ID);
    existsSyncMock.mockReturnValue(true);
    readFileSyncMock.mockReturnValue(Buffer.from("roster bytes"));
    parseWithFormatMock.mockReturnValue({ entries: [], rejected: [] });
    planRosterImportMock.mockResolvedValue(importPlan());
    applyRosterImportMock.mockResolvedValue(appliedImport());
    prismaMock.committeeUploadDiscrepancy.deleteMany.mockResolvedValue({
      count: 0,
    });
    prismaMock.committeeList.findMany.mockResolvedValue(termCommittees);
    prismaMock.committeeUploadDiscrepancy.findMany.mockResolvedValue([]);
    prismaMock.voterRecord.findMany.mockResolvedValue([]);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe("POST /api/admin/bulkLoadCommittees", () => {
    describe("Authentication tests", () => {
      const authConfig: AuthTestConfig = {
        endpointName: "/api/admin/bulkLoadCommittees",
        requiredPrivilege: PrivilegeLevel.Admin,
        mockRequest: () => importRequest(),
      };

      const setupMocks = () => {
        prismaMock.committeeUploadDiscrepancy.deleteMany.mockResolvedValue({
          count: 0,
        });
        prismaMock.voterRecord.findMany.mockResolvedValue([]);
      };

      const authTestSuite = createAuthTestSuite(
        authConfig,
        POST,
        mockAuthSession,
        mockHasPrivilege,
        setupMocks,
      );

      authTestSuite.forEach(({ description, runTest }) => {
        it(description, runTest);
      });
    });

    it("returns error when VERCEL env is set (blocks file-based load)", async () => {
      process.env.VERCEL = "1";
      authenticateAdmin();

      const response = await POST(importRequest());

      expect(response.status).toBe(200); // route returns 200 with error body
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesErrorSchema,
      );
      expect(json.error).toBe("Not available in this environment");
      expect(planRosterImportMock).not.toHaveBeenCalled();
      expect(applyRosterImportMock).not.toHaveBeenCalled();
    });

    it("returns the plan and writes nothing for a dry run", async () => {
      authenticateAdmin();

      const response = await POST(importRequest({ dryRun: true }));

      expect(response.status).toBe(200);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesResponseSchema,
      );
      expect(json.dryRun).toBe(true);
      expect(json.applied).toBeNull();
      expect(json.message).toBe("Import plan computed; nothing was written");
      expect(planRosterImportMock).toHaveBeenCalledTimes(1);
      expect(applyRosterImportMock).not.toHaveBeenCalled();
      expect(
        prismaMock.committeeUploadDiscrepancy.deleteMany,
      ).not.toHaveBeenCalled();
      expect(
        prismaMock.committeeUploadDiscrepancy.createMany,
      ).not.toHaveBeenCalled();
    });

    it("treats an omitted dryRun as a dry run", async () => {
      authenticateAdmin();

      const response = await POST(importRequest());

      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesResponseSchema,
      );
      expect(json.dryRun).toBe(true);
      expect(planRosterImportMock).toHaveBeenCalledTimes(1);
      expect(applyRosterImportMock).not.toHaveBeenCalled();
      expect(
        prismaMock.committeeUploadDiscrepancy.deleteMany,
      ).not.toHaveBeenCalled();
    });

    it("serializes Prisma Decimal and Date values to their wire strings", async () => {
      const discrepancy = createDiscrepancyEntry("VRCNUM1", {
        cityTown: "ROCHESTER",
        legDistrict: 1,
        electionDistrict: 1,
      });
      discrepancy.committee.ltedWeight = new Prisma.Decimal("12.5");
      planRosterImportMock.mockResolvedValue(
        importPlan({ discrepancies: new Map([["VRCNUM1", discrepancy]]) }),
      );
      prismaMock.voterRecord.findMany.mockResolvedValue([
        voterRecordRow({
          VRCNUM: "VRCNUM1",
          DOB: new Date("1980-02-03T00:00:00.000Z"),
          lastUpdate: new Date("2026-08-09T10:11:12.000Z"),
          originalRegDate: new Date("2001-04-05T00:00:00.000Z"),
        }),
      ]);
      authenticateAdmin();

      const response = await POST(importRequest());

      expect(response.status).toBe(200);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesResponseSchema,
      );
      expect(json.discrepanciesMap[0]?.[1].committee.ltedWeight).toBe("12.5");
      expect(json.recordsWithDiscrepancies[0]).toMatchObject({
        DOB: "1980-02-03T00:00:00.000Z",
        lastUpdate: "2026-08-09T10:11:12.000Z",
        originalRegDate: "2001-04-05T00:00:00.000Z",
      });
    });

    it("reads the named file from the data directory with the named format", async () => {
      authenticateAdmin();

      await POST(importRequest());

      const readPath = String(readFileSyncMock.mock.calls[0]?.[0]);
      expect(readPath.endsWith(`data/${FILE_NAME}`)).toBe(true);
      expect(parseWithFormatMock).toHaveBeenCalledWith(
        CURRENT_FORMAT,
        expect.anything(),
      );
    });

    it("applies the import and writes the discrepancy records when dryRun is false", async () => {
      const discrepancies = new Map([
        [
          "VRCNUM1",
          createDiscrepancyEntry("VRCNUM1", {
            cityTown: "ROCHESTER",
            legDistrict: 1,
            electionDistrict: 1,
          }),
        ],
        [
          "VRCNUM2",
          createDiscrepancyEntry("VRCNUM2", {
            cityTown: "ROCHESTER",
            legDistrict: 1,
            electionDistrict: 2,
          }),
        ],
      ]);
      applyRosterImportMock.mockResolvedValue(appliedImport({ discrepancies }));
      authenticateAdmin();
      prismaMock.committeeUploadDiscrepancy.createMany.mockResolvedValue(
        createdDiscrepancies,
      );
      prismaMock.voterRecord.findMany.mockResolvedValue([
        voterRecordRow({ VRCNUM: "VRCNUM1" }),
        voterRecordRow({ VRCNUM: "VRCNUM2" }),
      ]);

      const response = await POST(importRequest({ dryRun: false }));

      expect(response.status).toBe(200);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesResponseSchema,
      );
      expect(json.applied).toEqual({
        counts: {
          activations: 0,
          removals: 0,
          discrepancies: 2,
          skippedActivations: 0,
          unchanged: 0,
        },
        activations: [],
        removals: [],
        skippedActivations: [],
      });
      expect(json.dryRun).toBe(false);
      expect(json.message).toBe(
        "Applied: 0 of 2 planned activations written, 0 of 0 planned removals written",
      );
      expect(json.discrepanciesMap).toHaveLength(2);
      expect(json.recordsWithDiscrepancies).toHaveLength(2);
      expect(applyRosterImportMock).toHaveBeenCalledTimes(1);
      expect(planRosterImportMock).not.toHaveBeenCalled();
      expect(
        prismaMock.committeeUploadDiscrepancy.deleteMany,
      ).toHaveBeenCalledWith({ where: { resolvedAt: null } });
      expect(
        prismaMock.committeeUploadDiscrepancy.update,
      ).not.toHaveBeenCalled();
      // Only the advisory lock: nothing was reopened.
      expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1);
      expect(
        prismaMock.committeeUploadDiscrepancy.createMany,
      ).toHaveBeenCalledTimes(1);
      // Ids come from the term lookup, never the plan's placeholder committee id.
      expect(
        prismaMock.committeeUploadDiscrepancy.createMany,
      ).toHaveBeenCalledWith({
        data: [
          objectContainingMatcher({
            VRCNUM: "VRCNUM1",
            committeeId: 11,
            incomingMembershipType: "PETITIONED",
          }),
          objectContainingMatcher({ VRCNUM: "VRCNUM2", committeeId: 12 }),
        ],
      });
    });

    it("VRCNUM not found in DB: discrepancy still written (planning flags it)", async () => {
      const discrepancies = new Map([
        [
          "VRCNUM_NOT_IN_DB",
          createDiscrepancyEntry("VRCNUM_NOT_IN_DB", {
            cityTown: "ROCHESTER",
            legDistrict: 1,
            electionDistrict: 1,
          }),
        ],
      ]);
      applyRosterImportMock.mockResolvedValue(appliedImport({ discrepancies }));
      authenticateAdmin();
      prismaMock.committeeUploadDiscrepancy.createMany.mockResolvedValue(
        createdDiscrepancies,
      );
      prismaMock.voterRecord.findMany.mockResolvedValue([]);

      const response = await POST(importRequest({ dryRun: false }));

      expect(response.status).toBe(200);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesResponseSchema,
      );
      expect(json.discrepanciesMap).toHaveLength(1);
      expect(
        prismaMock.committeeUploadDiscrepancy.createMany,
      ).toHaveBeenCalledWith({
        data: [
          objectContainingMatcher({
            VRCNUM: "VRCNUM_NOT_IN_DB",
            committeeId: 11,
          }),
        ],
      });
    });

    it("reopens a previously resolved discrepancy in place so its id survives", async () => {
      const discrepancies = new Map([
        [
          "VRCNUM_AGAIN",
          createDiscrepancyEntry("VRCNUM_AGAIN", {
            cityTown: "ROCHESTER",
            legDistrict: 1,
            electionDistrict: 2,
          }),
        ],
        [
          "VRCNUM_NEW",
          createDiscrepancyEntry("VRCNUM_NEW", {
            cityTown: "ROCHESTER",
            legDistrict: 1,
            electionDistrict: 1,
          }),
        ],
      ]);
      applyRosterImportMock.mockResolvedValue(appliedImport({ discrepancies }));
      authenticateAdmin();
      prismaMock.committeeUploadDiscrepancy.findMany.mockResolvedValue([
        selectedRow<{ VRCNUM: string }>({ VRCNUM: "VRCNUM_AGAIN" }),
      ]);
      prismaMock.committeeUploadDiscrepancy.createMany.mockResolvedValue(
        createdDiscrepancies,
      );

      const response = await POST(importRequest({ dryRun: false }));

      expect(response.status).toBe(200);
      expect(
        prismaMock.committeeUploadDiscrepancy.findMany,
      ).toHaveBeenCalledWith({
        where: { VRCNUM: { in: ["VRCNUM_AGAIN", "VRCNUM_NEW"] } },
        select: { VRCNUM: true },
      });
      // The lock plus one bulk UPDATE; the reopen never goes through per-row update.
      expect(
        prismaMock.committeeUploadDiscrepancy.update,
      ).not.toHaveBeenCalled();
      expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(2);
      const [reopenSql, ...reopenParams] =
        prismaMock.$executeRaw.mock.calls[1]!;
      // Tagged-template call: the first argument is the strings array.
      expect(Array.from(reopenSql as TemplateStringsArray).join("?")).toMatch(
        /UPDATE "CommitteeUploadDiscrepancy"[\s\S]*FROM unnest\(/,
      );
      expect(reopenParams).toEqual([
        ["VRCNUM_AGAIN"],
        [12],
        [JSON.stringify(discrepancies.get("VRCNUM_AGAIN")!.discrepancies)],
        ["PETITIONED"],
      ]);
      expect(
        prismaMock.committeeUploadDiscrepancy.createMany,
      ).toHaveBeenCalledWith({
        data: [
          objectContainingMatcher({ VRCNUM: "VRCNUM_NEW", committeeId: 11 }),
        ],
      });
    });

    it("fails the apply when a discrepancy names a committee missing from the term", async () => {
      const discrepancies = new Map([
        [
          "VRCNUM1",
          createDiscrepancyEntry("VRCNUM1", {
            cityTown: "ROCHESTER",
            legDistrict: 9,
            electionDistrict: 9,
          }),
        ],
      ]);
      applyRosterImportMock.mockResolvedValue(appliedImport({ discrepancies }));
      authenticateAdmin();

      const response = await POST(importRequest({ dryRun: false }));

      expect(response.status).toBe(500);
      expect(
        prismaMock.committeeUploadDiscrepancy.createMany,
      ).not.toHaveBeenCalled();
    });

    it.each([
      ["a dry run", true, planRosterImportMock],
      ["an applied import", false, applyRosterImportMock],
    ])(
      "reports counts, removals, discrepancies and rejected rows for %s",
      async (_label, dryRun, importMock) => {
        const discrepancies = new Map([
          [
            "VRCNUM1",
            createDiscrepancyEntry("VRCNUM1", {
              cityTown: "ROCHESTER",
              legDistrict: 1,
              electionDistrict: 1,
            }),
          ],
        ]);
        const removals = [plannedRemoval("VRCNUM_GONE")];
        const rejectedRows = [
          { sourceRow: 42, reason: 'Unrecognized election type: "Appointed"' },
        ];
        importMock.mockResolvedValue(
          dryRun
            ? importPlan({ discrepancies, removals, rejectedRows })
            : appliedImport({ discrepancies, removals, rejectedRows }),
        );
        authenticateAdmin();
        prismaMock.committeeUploadDiscrepancy.createMany.mockResolvedValue(
          createdDiscrepancies,
        );

        const response = await POST(importRequest({ dryRun }));

        const json = await parseJsonResponseWith(
          response,
          bulkLoadCommitteesResponseSchema,
        );
        expect(json.counts).toEqual({
          entries: 3,
          matchedVoters: 3,
          activations: 2,
          unchanged: 0,
          removals: 1,
          discrepancies: 1,
          rejectedRows: 1,
        });
        expect(json.removals).toEqual([
          expect.objectContaining({ voterRecordId: "VRCNUM_GONE" }),
        ]);
        expect(json.discrepanciesMap).toHaveLength(1);
        expect(json.rejectedRows).toEqual(rejectedRows);
      },
    );

    it("reports applied outcomes apart from the plan when a live guard skips an activation", async () => {
      const committee = {
        cityTown: "ROCHESTER",
        legDistrict: 1,
        electionDistrict: 1,
        termId: DEFAULT_ACTIVE_TERM_ID,
      };
      const activation = (voterRecordId: string) => ({
        voterRecordId,
        committee,
        membershipType: "PETITIONED" as const,
      });
      const plan = importPlan({
        activations: [activation("VRCNUM_OK"), activation("VRCNUM_RACED")],
      });
      // Planning saw no discrepancies; the apply found VRCNUM_RACED active elsewhere.
      const appliedDiscrepancies = new Map([
        ["VRCNUM_RACED", createDiscrepancyEntry("VRCNUM_RACED", committee)],
      ]);
      applyRosterImportMock.mockResolvedValue({
        plan,
        applied: {
          activations: [{ ...activation("VRCNUM_OK"), seatNumber: 1 }],
          removals: [],
          skippedActivations: [
            { ...activation("VRCNUM_RACED"), reason: "active-elsewhere" },
          ],
          unchanged: [],
          discrepancies: appliedDiscrepancies,
          counts: {
            activations: 1,
            removals: 0,
            discrepancies: 1,
            skippedActivations: 1,
            unchanged: 0,
          },
        },
      } satisfies ApplyRosterImportResult);
      authenticateAdmin();
      prismaMock.committeeUploadDiscrepancy.createMany.mockResolvedValue(
        createdDiscrepancies,
      );
      prismaMock.voterRecord.findMany.mockResolvedValue([
        voterRecordRow({ VRCNUM: "VRCNUM_RACED" }),
      ]);

      const response = await POST(importRequest({ dryRun: false }));

      expect(response.status).toBe(200);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesResponseSchema,
      );
      // The plan is reported as planned; what happened is reported separately.
      expect(json.counts.activations).toBe(2);
      expect(json.counts.discrepancies).toBe(0);
      expect(json.applied?.counts).toEqual({
        activations: 1,
        removals: 0,
        discrepancies: 1,
        skippedActivations: 1,
        unchanged: 0,
      });
      expect(json.applied?.activations.map((a) => a.voterRecordId)).toEqual([
        "VRCNUM_OK",
      ]);
      expect(json.applied?.skippedActivations).toEqual([
        expect.objectContaining({
          voterRecordId: "VRCNUM_RACED",
          reason: "active-elsewhere",
        }),
      ]);
      // The persisted and serialized discrepancies are the applied ones.
      expect(json.discrepanciesMap).toHaveLength(
        json.applied?.counts.discrepancies ?? -1,
      );
      expect(json.discrepanciesMap[0]?.[0]).toBe("VRCNUM_RACED");
      expect(
        prismaMock.committeeUploadDiscrepancy.createMany,
      ).toHaveBeenCalledWith({
        data: [
          objectContainingMatcher({ VRCNUM: "VRCNUM_RACED", committeeId: 11 }),
        ],
      });
      expect(json.message).toBe(
        "Applied: 1 of 2 planned activations written, 1 skipped as live conflicts, 0 of 0 planned removals written",
      );
    });

    it("reports members a re-imported roster leaves as they are, planned and applied", async () => {
      const committee = {
        cityTown: "ROCHESTER",
        legDistrict: 1,
        electionDistrict: 1,
        termId: DEFAULT_ACTIVE_TERM_ID,
      };
      const placement = (voterRecordId: string) => ({
        voterRecordId,
        committee,
        membershipType: "PETITIONED" as const,
      });
      applyRosterImportMock.mockResolvedValue(
        appliedImport(
          {
            unchanged: [placement("VRCNUM_A"), placement("VRCNUM_B")],
            counts: {
              entries: 2,
              matchedVoters: 2,
              activations: 0,
              unchanged: 2,
              removals: 0,
              discrepancies: 0,
              rejectedRows: 0,
            },
          },
          {
            unchanged: [
              { voterRecordId: "VRCNUM_A", committee },
              { voterRecordId: "VRCNUM_B", committee },
            ],
          },
        ),
      );
      authenticateAdmin();

      const response = await POST(importRequest({ dryRun: false }));

      expect(response.status).toBe(200);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesResponseSchema,
      );
      expect(json.counts).toMatchObject({ activations: 0, unchanged: 2 });
      expect(json.applied?.counts).toMatchObject({
        activations: 0,
        unchanged: 2,
      });
      expect(json.message).toBe(
        "Applied: 0 of 0 planned activations written, 2 already active left unchanged, 0 of 0 planned removals written",
      );
    });

    it("reports the capacity failures that would stop the import", async () => {
      planRosterImportMock.mockResolvedValue(
        importPlan({
          capacityFailures: [
            { committee: "ROCHESTER-1-1", memberCount: 6, maxSeats: 4 },
          ],
        }),
      );
      authenticateAdmin();

      const response = await POST(importRequest());

      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesResponseSchema,
      );
      expect(json.capacityFailures).toEqual([
        { committee: "ROCHESTER-1-1", memberCount: 6, maxSeats: 4 },
      ]);
    });

    it("rejects a format it does not know without reading a file", async () => {
      authenticateAdmin();

      const response = await POST(
        importRequest({ format: "democratic-committee-export" }),
      );

      expect(response.status).toBe(422);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesErrorSchema,
      );
      expect(json).not.toHaveProperty("success");
      expect(json.error).toBe("Invalid request data");
      expect(readFileSyncMock).not.toHaveBeenCalled();
      expect(planRosterImportMock).not.toHaveBeenCalled();
    });

    it("rejects an archived format, naming it as archived", async () => {
      authenticateAdmin();

      const response = await POST(importRequest({ format: ARCHIVED_FORMAT }));

      expect(response.status).toBe(422);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesErrorSchema,
      );
      expect(json).not.toHaveProperty("success");
      expect(json.error).toContain(ARCHIVED_FORMAT);
      expect(json.error).toContain("archived");
      expect(readFileSyncMock).not.toHaveBeenCalled();
      expect(planRosterImportMock).not.toHaveBeenCalled();
    });

    it.each([
      "../secrets.csv",
      "nested/roster.csv",
      "/etc/passwd",
      "..\\secrets.csv",
    ])("rejects the file name %p without reading a file", async (fileName) => {
      authenticateAdmin();

      const response = await POST(importRequest({ fileName }));

      expect(response.status).toBe(422);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesErrorSchema,
      );
      expect(json).not.toHaveProperty("success");
      expect(json.error).toContain("data");
      expect(existsSyncMock).not.toHaveBeenCalled();
      expect(readFileSyncMock).not.toHaveBeenCalled();
      expect(planRosterImportMock).not.toHaveBeenCalled();
    });

    it("returns a clear error when the named file is not in the data directory", async () => {
      existsSyncMock.mockReturnValue(false);
      authenticateAdmin();

      const response = await POST(importRequest());

      expect(response.status).toBe(404);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesErrorSchema,
      );
      expect(json).not.toHaveProperty("success");
      expect(json.error).toContain(FILE_NAME);
      expect(readFileSyncMock).not.toHaveBeenCalled();
      expect(planRosterImportMock).not.toHaveBeenCalled();
    });

    it("returns 409 when there is no active committee term", async () => {
      getActiveTermIdMock.mockRejectedValue(
        new NoActiveTermError(),
      );
      authenticateAdmin();

      const response = await POST(importRequest());

      expect(response.status).toBe(409);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesErrorSchema,
      );
      expect(json.error).toBe(
        "No active committee term. Create one in Admin > Terms first.",
      );
      expect(planRosterImportMock).not.toHaveBeenCalled();
    });

    it("refuses to apply an over-capacity plan with a structured 422", async () => {
      const capacityFailures = [
        { committee: "ROCHESTER-1-1", memberCount: 6, maxSeats: 4 },
        { committee: "BRIGHTON-2-3", memberCount: 5, maxSeats: 4 },
      ];
      applyRosterImportMock.mockRejectedValue(
        new RosterCapacityError(capacityFailures),
      );
      authenticateAdmin();

      const response = await POST(importRequest({ dryRun: false }));

      expect(response.status).toBe(422);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesErrorSchema,
      );
      expect(json).not.toHaveProperty("success");
      expect(json.error).toContain("ROCHESTER-1-1");
      expect(json.capacityFailures).toEqual(capacityFailures);
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(
        prismaMock.committeeUploadDiscrepancy.deleteMany,
      ).not.toHaveBeenCalled();
    });

    it("answers a file that is not the declared format with the parser's reason, writing nothing", async () => {
      parseWithFormatMock.mockImplementation(() => {
        throw new RosterFormatError(
          "boe-elected-list",
          "the header row has 1 tab-separated, 12 comma-separated fields, not the 52 this format expects",
        );
      });
      authenticateAdmin();

      const response = await POST(importRequest({ dryRun: false }));

      expect(response.status).toBe(422);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesErrorSchema,
      );
      expect(json).not.toHaveProperty("success");
      expect(json.error).toBe(
        "File is not the boe-elected-list format: the header row has 1 tab-separated, 12 comma-separated fields, not the 52 this format expects",
      );
      expect(planRosterImportMock).not.toHaveBeenCalled();
      expect(applyRosterImportMock).not.toHaveBeenCalled();
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(
        prismaMock.committeeUploadDiscrepancy.deleteMany,
      ).not.toHaveBeenCalled();
    });

    it("failed load leaves unresolved discrepancies intact", async () => {
      applyRosterImportMock.mockRejectedValue(new Error("Unreadable file"));
      authenticateAdmin();

      const response = await POST(importRequest({ dryRun: false }));

      expect(response.status).toBe(500);
      const json = await parseJsonResponseWith(
        response,
        bulkLoadCommitteesErrorSchema,
      );
      expect(json.error).toBe("Internal server error");
      expect(
        prismaMock.committeeUploadDiscrepancy.deleteMany,
      ).not.toHaveBeenCalled();
    });
  });
});
