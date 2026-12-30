/**
 * Committee detail read model — route tests for
 * GET /api/committee/[committeeListId]/detail. See plan §5 "Detail" / §12.1
 * and .scratch/committees-workspace/history-inventory.md §4.
 */

import { PrivilegeLevel, Prisma } from "@prisma/client";
import type { NextRequest } from "next/server";
import { GET } from "~/app/api/committee/[committeeListId]/detail/route";
import { canSeeMemberContact } from "~/app/api/lib/committeeRead";
import type * as CommitteeReadModule from "~/app/api/lib/committeeRead";
import {
  committeeDetailResponseSchema,
  COMMITTEE_DETAIL_HISTORY_LIMIT,
  type CommitteeDetailResponse,
  type HistoryEvent,
} from "~/lib/validations/committee";
import {
  createMockSession,
  createMockRequest,
  createAuthTestSuite,
  createMockGovernanceConfig,
  expectErrorResponse,
  parseJsonResponse,
  parseJsonResponseWith,
  getAuditLogMock,
  getMembershipMock,
  getMeetingRecordMock,
  firstCallArg,
  resolvesTo,
  DEFAULT_ACTIVE_TERM_ID,
} from "../../utils/testUtils";
import {
  mockAuthSession,
  prismaMock,
} from "../../utils/mocks";

// The real policy, wrapped so one test can widen it.
jest.mock("~/app/api/lib/committeeRead", () => {
  const actual = jest.requireActual<typeof CommitteeReadModule>(
    "~/app/api/lib/committeeRead",
  );
  return {
    ...actual,
    canSeeMemberContact: jest.fn(actual.canSeeMemberContact),
  };
});

type CommitteeListMock = { findUnique: jest.Mock };
type UserJurisdictionMock = { findMany: jest.Mock };

function getCommitteeListMock(): CommitteeListMock {
  return (prismaMock as unknown as { committeeList: CommitteeListMock })
    .committeeList;
}

function getUserJurisdictionMock(): UserJurisdictionMock {
  return (prismaMock as unknown as { userJurisdiction: UserJurisdictionMock })
    .userJurisdiction;
}

// --- Fixtures ----------------------------------------------------------------

const TERM = {
  id: DEFAULT_ACTIVE_TERM_ID,
  label: "2024–2026",
  startDate: new Date("2024-01-01T00:00:00.000Z"),
  endDate: new Date("2026-12-31T00:00:00.000Z"),
  isActive: true,
  createdAt: new Date("2024-01-01T00:00:00.000Z"),
};

const ADMIN_USER_ID = "admin-user-id";
const LEADER_USER_ID = "leader-user-id";

type CrosswalkAssemblyDistrictRow = Prisma.LtedDistrictCrosswalkGetPayload<{
  select: { stateAssemblyDistrict: true };
}>;

function mockCrosswalkLookup(row: CrosswalkAssemblyDistrictRow | null): void {
  prismaMock.ltedDistrictCrosswalk.findUnique.mockImplementation(
    (_args: Prisma.LtedDistrictCrosswalkFindUniqueArgs) =>
      resolvesTo<CrosswalkAssemblyDistrictRow | null>(row),
  );
}

function mockSeat(overrides: {
  seatNumber: number;
  isPetitioned?: boolean;
  weight?: number | null;
}) {
  return {
    id: `seat-${String(overrides.seatNumber)}`,
    committeeListId: 1,
    termId: DEFAULT_ACTIVE_TERM_ID,
    seatNumber: overrides.seatNumber,
    isPetitioned: overrides.isPetitioned ?? false,
    weight:
      overrides.weight != null ? new Prisma.Decimal(overrides.weight) : null,
  };
}

function mockVoter(overrides: {
  VRCNUM: string;
  firstName?: string;
  lastName?: string;
  email?: string | null;
  telephone?: string | null;
}) {
  return {
    VRCNUM: overrides.VRCNUM,
    firstName: overrides.firstName ?? "Jane",
    middleInitial: "Q",
    lastName: overrides.lastName ?? "Doe",
    suffixName: "JR",
    email: overrides.email ?? null,
    telephone: overrides.telephone ?? null,
  };
}

/** A membership as the route's three membership queries each see it. */
function mockMembership(overrides: {
  id: string;
  VRCNUM: string;
  status?: string;
  seatNumber?: number | null;
  membershipType?: string | null;
  firstName?: string;
  lastName?: string;
  email?: string | null;
  telephone?: string | null;
  submissionMetadata?: Record<string, unknown> | null;
  submittedAt?: Date;
  submittedById?: string | null;
  submittedByName?: string | null;
  petitionSeatNumber?: number | null;
  petitionPrimaryDate?: Date | null;
  petitionVoteCount?: number | null;
  exitReportedAt?: Date | null;
  exitReportedKind?: "RESIGNATION" | "REMOVAL" | null;
  exitReportedById?: string | null;
  exitReportedByName?: string | null;
  removalReason?: string | null;
  removalNotes?: string | null;
  resignationDateReceived?: Date | null;
  resignationMethod?: string | null;
  /** A replacement's candidate, paired with this row's Exit Report. */
  replacement?: { id: string; status: string; VRCNUM: string; firstName: string; lastName: string };
}) {
  return {
    id: overrides.id,
    voterRecordId: overrides.VRCNUM,
    committeeListId: 1,
    termId: DEFAULT_ACTIVE_TERM_ID,
    status: overrides.status ?? "ACTIVE",
    seatNumber: overrides.seatNumber ?? null,
    membershipType: overrides.membershipType ?? "APPOINTED",
    submissionMetadata: overrides.submissionMetadata ?? null,
    submittedAt: overrides.submittedAt ?? new Date("2025-03-01T12:00:00.000Z"),
    submittedById: overrides.submittedById ?? null,
    submittedBy:
      overrides.submittedById != null
        ? {
            id: overrides.submittedById,
            name: overrides.submittedByName ?? null,
          }
        : null,
    petitionSeatNumber: overrides.petitionSeatNumber ?? null,
    petitionPrimaryDate: overrides.petitionPrimaryDate ?? null,
    petitionVoteCount: overrides.petitionVoteCount ?? null,
    exitReportedAt: overrides.exitReportedAt ?? null,
    exitReportedKind: overrides.exitReportedKind ?? null,
    exitReportedById: overrides.exitReportedById ?? null,
    exitReportedBy:
      overrides.exitReportedById != null
        ? { id: overrides.exitReportedById, name: overrides.exitReportedByName ?? null }
        : null,
    removalReason: overrides.removalReason ?? null,
    removalNotes: overrides.removalNotes ?? null,
    resignationDateReceived: overrides.resignationDateReceived ?? null,
    resignationMethod: overrides.resignationMethod ?? null,
    replacementMembershipId: overrides.replacement?.id ?? null,
    replacementMembership: overrides.replacement
      ? {
          id: overrides.replacement.id,
          status: overrides.replacement.status,
          voterRecord: {
            VRCNUM: overrides.replacement.VRCNUM,
            firstName: overrides.replacement.firstName,
            middleInitial: "Q",
            lastName: overrides.replacement.lastName,
            suffixName: "JR",
          },
        }
      : null,
    voterRecord: mockVoter(overrides),
  };
}

type Membership = ReturnType<typeof mockMembership>;

function mockCommittee(overrides: {
  id?: number;
  cityTown?: string;
  legDistrict?: number;
  electionDistrict?: number;
  termId?: string;
  ltedWeight?: number | null;
  seats?: ReturnType<typeof mockSeat>[];
  memberships?: Membership[];
}) {
  const memberships = overrides.memberships ?? [];
  return {
    id: overrides.id ?? 1,
    cityTown: overrides.cityTown ?? "Test City",
    legDistrict: overrides.legDistrict ?? 1,
    electionDistrict: overrides.electionDistrict ?? 1,
    termId: overrides.termId ?? DEFAULT_ACTIVE_TERM_ID,
    ltedWeight:
      overrides.ltedWeight != null
        ? new Prisma.Decimal(overrides.ltedWeight)
        : null,
    term: TERM,
    seats: overrides.seats ?? [],
    // What the include returns: ACTIVE memberships only.
    memberships: memberships.filter((m) => m.status === "ACTIVE"),
  };
}

type MembershipFindManyArgs = {
  where?: { status?: string; membershipType?: string } & Record<
    string,
    unknown
  >;
};

/**
 * Serves the committee and its memberships to every query the route issues:
 * committeeList.findUnique (ACTIVE only), and committeeMembership.findMany
 * dispatched on `where` (SUBMITTED → pending, PETITIONED → petition context,
 * otherwise every membership for history).
 */
function mockCommitteeWithMemberships(
  committee: ReturnType<typeof mockCommittee>,
  memberships: Membership[],
) {
  getCommitteeListMock().findUnique.mockResolvedValue(committee);
  getMembershipMock(prismaMock).findMany.mockImplementation(
    (args: MembershipFindManyArgs) => {
      if (args.where?.status === "SUBMITTED") {
        return Promise.resolve(
          memberships.filter((m) => m.status === "SUBMITTED"),
        );
      }
      if (args.where?.exitReportedAt !== undefined) {
        return Promise.resolve(
          memberships.filter(
            (m) => m.status === "ACTIVE" && m.exitReportedAt != null,
          ),
        );
      }
      if (args.where?.membershipType === "PETITIONED") {
        return Promise.resolve(
          memberships.filter(
            (m) =>
              m.membershipType === "PETITIONED" && m.petitionSeatNumber != null,
          ),
        );
      }
      return Promise.resolve(memberships);
    },
  );
}

function membershipFindManyCalls(): MembershipFindManyArgs[] {
  return getMembershipMock(prismaMock).findMany.mock.calls.map(
    (call) => (call as [MembershipFindManyArgs])[0],
  );
}

function mockAuditRow(overrides: {
  id: string;
  action: string;
  entityId: string;
  timestamp?: Date;
  userRole?: PrivilegeLevel;
  userName?: string | null;
  afterValue?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}) {
  return {
    id: overrides.id,
    action: overrides.action,
    entityType: "CommitteeMembership",
    entityId: overrides.entityId,
    timestamp: overrides.timestamp ?? new Date("2025-06-01T12:00:00.000Z"),
    userRole: overrides.userRole ?? PrivilegeLevel.Admin,
    beforeValue: null as Record<string, unknown> | null,
    afterValue: overrides.afterValue ?? null,
    metadata: overrides.metadata ?? null,
    user: { name: overrides.userName ?? "Staff Member" },
  };
}

/** The `action: { in: [...] }` list a history query asks for, if any. */
function requestedActions(
  args: Prisma.AuditLogFindManyArgs,
): string[] | undefined {
  const filter = args.where?.action;
  if (typeof filter !== "object" || filter === null) return undefined;
  return "in" in filter && Array.isArray(filter.in) ? filter.in : undefined;
}

/**
 * Serves `rows` like the database would: filtered by `where.action.in`,
 * ordered `timestamp desc, id desc`, then paged by `cursor` / `skip` / `take`.
 */
function serveAuditRows(rows: Array<ReturnType<typeof mockAuditRow>>) {
  const sorted = [...rows].sort(
    (a, b) =>
      b.timestamp.getTime() - a.timestamp.getTime() ||
      (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
  prismaMock.auditLog.findMany.mockImplementation(
    (args: Prisma.AuditLogFindManyArgs = {}) => {
      const actions = requestedActions(args);
      const matching = actions
        ? sorted.filter((r) => actions.includes(r.action))
        : sorted;
      let start = args.skip ?? 0;
      if (args.cursor) {
        const cursorIndex = matching.findIndex((r) => r.id === args.cursor?.id);
        if (cursorIndex < 0) {
          throw new Error(
            `cursor ${String(args.cursor.id)} is not a served row`,
          );
        }
        start += cursorIndex;
      }
      return resolvesTo(
        matching.slice(start, start + (args.take ?? matching.length)),
      );
    },
  );
}

function adminSession() {
  mockAuthSession(
    createMockSession({
      user: { id: ADMIN_USER_ID, privilegeLevel: PrivilegeLevel.Admin },
    }),
  );
}

function leaderSession() {
  mockAuthSession(
    createMockSession({
      user: { id: LEADER_USER_ID, privilegeLevel: PrivilegeLevel.Leader },
    }),
  );
}

function leaderJurisdictions(
  jurisdictions: Array<{ cityTown: string; legDistrict: number | null }>,
) {
  getUserJurisdictionMock().findMany.mockResolvedValue(jurisdictions);
}

function detailRequest(): NextRequest {
  return createMockRequest({}, {}, { method: "GET" });
}

function routeContext(committeeListId: string) {
  return { params: Promise.resolve({ committeeListId }) };
}

async function getDetail(committeeListId = "1") {
  const response = await GET(detailRequest(), routeContext(committeeListId));
  expect(response.status).toBe(200);
  return parseJsonResponseWith(response, committeeDetailResponseSchema);
}

function eventsOfKind<K extends HistoryEvent["kind"]>(
  body: CommitteeDetailResponse,
  kind: K,
): Array<Extract<HistoryEvent, { kind: K }>> {
  return body.history.events.filter(
    (e): e is Extract<HistoryEvent, { kind: K }> => e.kind === kind,
  );
}

/** Keys as the JSON body carries them (Zod output keeps optional keys as undefined). */
function jsonKeys(value: unknown): string[] {
  const parsed: unknown = JSON.parse(JSON.stringify(value));
  return typeof parsed === "object" && parsed !== null
    ? Object.keys(parsed)
    : [];
}

const PII_STRINGS = [
  "leader@example.com",
  "585-555-0100",
  "585-555-0199",
  "Please seat her quickly",
  "Moved to Florida",
  "Executive session notes",
  "Committee already full",
  "Staff Member",
] as const;

/**
 * A committee with one active member (with contact), one pending replacement
 * request (with contact + notes), and one removed member — the fixture the
 * PII and pending tests share.
 */
function seedRichCommittee() {
  const active = mockMembership({
    id: "m-active",
    VRCNUM: "V-ACTIVE",
    seatNumber: 1,
    firstName: "Alice",
    lastName: "Active",
    email: "alice@example.com",
    telephone: "585-555-0100",
    submissionMetadata: { email: "leader@example.com" },
    // The outgoing half of a replacement: an Exit Report paired with m-pending.
    exitReportedAt: new Date("2025-03-01T12:00:00.000Z"),
    exitReportedKind: "REMOVAL",
    exitReportedById: LEADER_USER_ID,
    removalReason: "OTHER",
    removalNotes: "Replacement request",
    replacement: {
      id: "m-pending",
      status: "SUBMITTED",
      VRCNUM: "V-PENDING",
      firstName: "Pat",
      lastName: "Pending",
    },
  });
  const removed = mockMembership({
    id: "m-removed",
    VRCNUM: "V-REMOVED",
    status: "REMOVED",
    firstName: "Rob",
    lastName: "Removed",
  });
  const pending = mockMembership({
    id: "m-pending",
    VRCNUM: "V-PENDING",
    status: "SUBMITTED",
    firstName: "Pat",
    lastName: "Pending",
    telephone: "585-555-0199",
    submittedById: LEADER_USER_ID,
    submittedByName: "Staff Member",
    submissionMetadata: {
      requestNotes: "Please seat her quickly",
      eligibilityWarnings: [{ code: "INACTIVE_STATUS" }],
    },
  });
  const committee = mockCommittee({
    seats: [mockSeat({ seatNumber: 1 }), mockSeat({ seatNumber: 2 })],
    memberships: [active, removed, pending],
  });
  mockCommitteeWithMemberships(committee, [active, removed, pending]);
  return { active, removed, pending };
}

describe("GET /api/committee/[committeeListId]/detail", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getCommitteeListMock().findUnique.mockResolvedValue(null);
    getMembershipMock(prismaMock).findMany.mockResolvedValue([]);
    getAuditLogMock(prismaMock).findMany.mockResolvedValue([]);
    getMeetingRecordMock(prismaMock).findMany.mockResolvedValue([]);
    getUserJurisdictionMock().findMany.mockResolvedValue([]);
  });

  // -------------------------------------------------------------------------
  // Auth
  // -------------------------------------------------------------------------
  describe("authentication and authorization", () => {
    const authSuite = createAuthTestSuite(
      {
        endpointName: "GET /api/committee/[committeeListId]/detail",
        requiredPrivilege: PrivilegeLevel.Leader,
        mockRequest: detailRequest,
      },
      (req) => GET(req, routeContext("1")),
      mockAuthSession,
      () => {
        mockCommitteeWithMemberships(mockCommittee({}), []);
        leaderJurisdictions([{ cityTown: "Test City", legDistrict: 1 }]);
      },
    );

    for (const { description, runTest } of authSuite) {
      it(description, runTest);
    }

    it("returns 401 before touching the database", async () => {
      mockAuthSession(null);
      const response = await GET(detailRequest(), routeContext("1"));
      expect(response.status).toBe(401);
      expect(getCommitteeListMock().findUnique).not.toHaveBeenCalled();
    });

    it.each([PrivilegeLevel.ReadAccess, PrivilegeLevel.RequestAccess])(
      "returns 403 for %s before touching the database",
      async (privilegeLevel) => {
        mockAuthSession(createMockSession({ user: { privilegeLevel } }));
        const response = await GET(detailRequest(), routeContext("1"));
        await expectErrorResponse(
          response,
          403,
          "User does not have sufficient privilege",
        );
        expect(getCommitteeListMock().findUnique).not.toHaveBeenCalled();
      },
    );
  });

  // -------------------------------------------------------------------------
  // Params
  // -------------------------------------------------------------------------
  describe("route params", () => {
    it.each(["abc", "0", "-1", "1.5", ""])(
      "returns 400 for committeeListId %j",
      async (id) => {
        adminSession();
        const response = await GET(detailRequest(), routeContext(id));
        expect(response.status).toBe(400);
        const body = await parseJsonResponse<{ error: string }>(response);
        expect(body.error).toContain(
          "committeeListId must be a positive integer",
        );
        expect(getCommitteeListMock().findUnique).not.toHaveBeenCalled();
      },
    );

    it("returns 400 when the route context is missing", async () => {
      adminSession();
      const response = await GET(detailRequest());
      expect(response.status).toBe(400);
    });
  });

  // -------------------------------------------------------------------------
  // Scope
  // -------------------------------------------------------------------------
  describe("scope", () => {
    it("returns 404 for an unknown committeeListId", async () => {
      adminSession();
      const response = await GET(detailRequest(), routeContext("999"));
      await expectErrorResponse(response, 404, "Committee not found");
      expect(getCommitteeListMock().findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 999 } }),
      );
      expect(getMembershipMock(prismaMock).findMany).not.toHaveBeenCalled();
    });

    it("returns 404 for a committee outside the active term, even for Admin", async () => {
      adminSession();
      mockCommitteeWithMemberships(
        mockCommittee({ termId: "term-old-2022-2024" }),
        [],
      );
      const response = await GET(detailRequest(), routeContext("1"));
      await expectErrorResponse(response, 404, "Committee not found");
      expect(getMembershipMock(prismaMock).findMany).not.toHaveBeenCalled();
    });

    it("returns 403 for a Leader whose jurisdictions do not cover the committee", async () => {
      leaderSession();
      leaderJurisdictions([{ cityTown: "Greece", legDistrict: null }]);
      mockCommitteeWithMemberships(
        mockCommittee({ cityTown: "Webster", legDistrict: 4 }),
        [],
      );

      const response = await GET(detailRequest(), routeContext("1"));

      await expectErrorResponse(
        response,
        403,
        "You do not have access to this committee",
      );
      expect(getUserJurisdictionMock().findMany).toHaveBeenCalledWith({
        where: { userId: LEADER_USER_ID, termId: DEFAULT_ACTIVE_TERM_ID },
      });
      // Nothing beyond the committee row is read for a denied caller.
      expect(getMembershipMock(prismaMock).findMany).not.toHaveBeenCalled();
      expect(getAuditLogMock(prismaMock).findMany).not.toHaveBeenCalled();
    });

    it("returns 403 for a Leader whose jurisdiction is the right town but a different LD", async () => {
      leaderSession();
      leaderJurisdictions([{ cityTown: "ROCHESTER", legDistrict: 21 }]);
      mockCommitteeWithMemberships(
        mockCommittee({ cityTown: "ROCHESTER", legDistrict: 22 }),
        [],
      );
      const response = await GET(detailRequest(), routeContext("1"));
      expect(response.status).toBe(403);
    });

    it("returns 403 for a Leader with no jurisdictions", async () => {
      leaderSession();
      leaderJurisdictions([]);
      mockCommitteeWithMemberships(mockCommittee({}), []);
      const response = await GET(detailRequest(), routeContext("1"));
      expect(response.status).toBe(403);
    });

    it("succeeds for a Leader whose all-LD jurisdiction covers the committee", async () => {
      leaderSession();
      leaderJurisdictions([{ cityTown: "Test City", legDistrict: null }]);
      mockCommitteeWithMemberships(
        mockCommittee({ id: 7, legDistrict: 3, electionDistrict: 12 }),
        [],
      );

      const body = await getDetail("7");

      expect(body.committee).toEqual({
        committeeListId: 7,
        cityTown: "Test City",
        legDistrict: 3,
        electionDistrict: 12,
        termId: DEFAULT_ACTIVE_TERM_ID,
        ltedWeight: null,
        assemblyDistrict: null,
      });
    });

    it("does not consult jurisdictions for Admin", async () => {
      adminSession();
      mockCommitteeWithMemberships(mockCommittee({}), []);
      await getDetail();
      expect(getUserJurisdictionMock().findMany).not.toHaveBeenCalled();
    });

    it("scopes memberships, pending, petition and history queries to the active term", async () => {
      adminSession();
      mockCommitteeWithMemberships(mockCommittee({}), []);
      await getDetail();

      expect(getCommitteeListMock().findUnique).toHaveBeenCalledWith({
        where: { id: 1 },
        include: {
          memberships: {
            where: { status: "ACTIVE", termId: DEFAULT_ACTIVE_TERM_ID },
            include: { voterRecord: true },
          },
          seats: { orderBy: { seatNumber: "asc" } },
          term: true,
        },
      });
      for (const call of membershipFindManyCalls()) {
        expect(call.where).toMatchObject({
          committeeListId: 1,
          termId: DEFAULT_ACTIVE_TERM_ID,
        });
      }
    });
  });

  // -------------------------------------------------------------------------
  // Identity, rollup, rows, weight summary
  // -------------------------------------------------------------------------
  describe("summary", () => {
    it("returns identity, term, rollup, rows and weight summary for the committee", async () => {
      adminSession();
      const seated = mockMembership({
        id: "m-1",
        VRCNUM: "V-1",
        seatNumber: 2,
        membershipType: "PETITIONED",
      });
      const loose = mockMembership({
        id: "m-2",
        VRCNUM: "V-2",
        seatNumber: null,
      });
      const pending = mockMembership({
        id: "m-3",
        VRCNUM: "V-3",
        status: "SUBMITTED",
      });
      mockCommitteeWithMemberships(
        mockCommittee({
          ltedWeight: 1,
          seats: [
            mockSeat({ seatNumber: 1, isPetitioned: true, weight: null }),
            mockSeat({ seatNumber: 2, isPetitioned: true, weight: 0.25 }),
            mockSeat({ seatNumber: 3 }),
          ],
          memberships: [seated, loose, pending],
        }),
        [seated, loose, pending],
      );

      const body = await getDetail();

      expect(body.committee.ltedWeight).toBe("1");
      expect(body.term).toEqual({
        id: DEFAULT_ACTIVE_TERM_ID,
        label: "2024–2026",
        startDate: "2024-01-01",
        endDate: "2026-12-31",
      });
      expect(body.maxSeatsPerLted).toBe(4);
      expect(body.rollup).toEqual({
        committeeListId: 1,
        cityTown: "Test City",
        legDistrict: 1,
        electionDistrict: 1,
        filled: 1,
        totalSeats: 3,
        unassignedCount: 1,
        pendingCount: 1,
        designationWeight: 0.25,
        missingWeightSeatNumbers: [1],
      });
      expect(body.rows.map((r) => r.seatNumber)).toEqual([1, 2, 3, null]);
      expect(body.rows[1]?.occupant?.VRCNUM).toBe("V-1");
      expect(body.rows[3]).toMatchObject({ unassigned: true });
      expect(body.designationWeightSummary).toMatchObject({
        totalWeight: 0.25,
        totalContributingSeats: 1,
        missingWeightSeatNumbers: [1],
      });
      expect(body.designationWeightSummary.seats).toHaveLength(3);
    });

    it("returns the committee's AD from its LTED's crosswalk row, trimmed", async () => {
      adminSession();
      mockCommitteeWithMemberships(
        mockCommittee({
          cityTown: "GREECE",
          legDistrict: 2,
          electionDistrict: 7,
        }),
        [],
      );
      mockCrosswalkLookup({
        stateAssemblyDistrict: " 134 ",
      });

      const body = await getDetail();

      expect(body.committee.assemblyDistrict).toBe("134");
      expect(body.requireAssemblyDistrictMatch).toBe(true);
      expect(prismaMock.ltedDistrictCrosswalk.findUnique).toHaveBeenCalledWith({
        where: {
          cityTown_legDistrict_electionDistrict: {
            cityTown: "GREECE",
            legDistrict: 2,
            electionDistrict: 7,
          },
        },
        select: { stateAssemblyDistrict: true },
      });
    });

    it("returns a null AD when the committee's ED has no crosswalk entry", async () => {
      adminSession();
      mockCommitteeWithMemberships(mockCommittee({}), []);
      mockCrosswalkLookup(null);

      const body = await getDetail();

      expect(body.committee.assemblyDistrict).toBeNull();
    });

    it("returns the AD and the flag when the AD check is off", async () => {
      adminSession();
      mockCommitteeWithMemberships(mockCommittee({}), []);
      mockCrosswalkLookup({
        stateAssemblyDistrict: "134",
      });
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ requireAssemblyDistrictMatch: false }),
      );

      const body = await getDetail();

      expect(body.committee.assemblyDistrict).toBe("134");
      expect(body.requireAssemblyDistrictMatch).toBe(false);
    });

    it("synthesizes maxSeatsPerLted vacant seats when the committee has no Seat rows", async () => {
      adminSession();
      mockCommitteeWithMemberships(mockCommittee({ seats: [] }), []);
      const body = await getDetail();
      expect(body.rollup.totalSeats).toBe(4);
      expect(body.rows).toHaveLength(4);
      expect(body.rows.every((r) => r.occupant === null)).toBe(true);
    });

    it("returns 409 when two active memberships claim the same seat", async () => {
      adminSession();
      const a = mockMembership({ id: "m-a", VRCNUM: "V-A", seatNumber: 1 });
      const b = mockMembership({ id: "m-b", VRCNUM: "V-B", seatNumber: 1 });
      mockCommitteeWithMemberships(
        mockCommittee({
          seats: [mockSeat({ seatNumber: 1 })],
          memberships: [a, b],
        }),
        [a, b],
      );
      const response = await GET(detailRequest(), routeContext("1"));
      expect(response.status).toBe(409);
      const body = await parseJsonResponse<{ error: string }>(response);
      expect(body.error).toMatch(/Data integrity error/);
    });

    it("returns 500 for unexpected errors", async () => {
      adminSession();
      getCommitteeListMock().findUnique.mockRejectedValue(
        new Error("DB connection lost"),
      );
      const response = await GET(detailRequest(), routeContext("1"));
      await expectErrorResponse(response, 500, "Internal server error");
    });
  });

  // -------------------------------------------------------------------------
  // Pending
  // -------------------------------------------------------------------------
  describe("pending memberships", () => {
    it("lists SUBMITTED memberships with replacement target for a Leader in jurisdiction", async () => {
      leaderSession();
      leaderJurisdictions([{ cityTown: "Test City", legDistrict: 1 }]);
      seedRichCommittee();

      const body = await getDetail();

      expect(body.pending).toEqual([
        {
          membershipId: "m-pending",
          voterRecordId: "V-PENDING",
          firstName: "Pat",
          middleInitial: "Q",
          lastName: "Pending",
          suffixName: "JR",
          submittedAt: "2025-03-01T12:00:00.000Z",
          isOwnSubmission: true,
          replacementFor: {
            voterRecordId: "V-ACTIVE",
            firstName: "Alice",
            middleInitial: "Q",
            lastName: "Active",
            suffixName: "JR",
          },
          replacementExitReport: {
            membershipId: "m-active",
            voterRecordId: "V-ACTIVE",
            firstName: "Alice",
            middleInitial: "Q",
            lastName: "Active",
            suffixName: "JR",
            seatNumber: 1,
            kind: "REMOVAL",
            reportedAt: "2025-03-01T12:00:00.000Z",
            isOwnReport: true,
            complete: true,
            letter: null,
            replacement: {
              membershipId: "m-pending",
              voterRecordId: "V-PENDING",
              firstName: "Pat",
              middleInitial: "Q",
              lastName: "Pending",
              suffixName: "JR",
            },
          },
        },
      ]);
      // One replacement, one pending item: the paired report isn't counted again.
      expect(body.rollup.pendingCount).toBe(1);
      const pendingQuery = membershipFindManyCalls().find(
        (c) => c.where?.status === "SUBMITTED",
      );
      expect(pendingQuery?.where).toEqual({
        committeeListId: 1,
        termId: DEFAULT_ACTIVE_TERM_ID,
        status: "SUBMITTED",
      });
    });

    it("adds submitter, notes, warnings and contact for Admin", async () => {
      adminSession();
      seedRichCommittee();

      const body = await getDetail();

      expect(body.pending[0]).toMatchObject({
        isOwnSubmission: false,
        submittedBy: { id: LEADER_USER_ID, name: "Staff Member" },
        requestNotes: "Please seat her quickly",
        eligibilityWarnings: [{ code: "INACTIVE_STATUS" }],
        contact: { email: null, phone: "585-555-0199" },
      });
    });

    it("ignores a leftover submissionMetadata.removeMemberId", async () => {
      adminSession();
      const active = mockMembership({ id: "m-a", VRCNUM: "V-A", seatNumber: 1 });
      const pending = mockMembership({
        id: "m-p",
        VRCNUM: "V-P",
        status: "SUBMITTED",
        submissionMetadata: { removeMemberId: "V-A" },
      });
      mockCommitteeWithMemberships(
        mockCommittee({ memberships: [active, pending] }),
        [active, pending],
      );
      const body = await getDetail();
      expect(body.pending[0]?.replacementFor).toBeNull();
      expect(body.pending[0]?.replacementExitReport).toBeNull();
    });

    it("returns replacementFor null for a plain add", async () => {
      adminSession();
      const pending = mockMembership({
        id: "m-p",
        VRCNUM: "V-P",
        status: "SUBMITTED",
      });
      mockCommitteeWithMemberships(mockCommittee({ memberships: [pending] }), [
        pending,
      ]);
      const body = await getDetail();
      expect(body.pending[0]?.replacementFor).toBeNull();
    });
  });

  describe("pending Exit Reports", () => {
    const REPORTED_AT = new Date("2026-10-30T15:04:05.678Z");
    const seedReported = () => {
      const reported = mockMembership({
        id: "m-reported",
        VRCNUM: "V-REP",
        firstName: "Rita",
        lastName: "Reported",
        status: "ACTIVE",
        seatNumber: 1,
        exitReportedAt: REPORTED_AT,
        exitReportedKind: "RESIGNATION",
        exitReportedById: LEADER_USER_ID,
        exitReportedByName: "Lee Leader",
        removalReason: "OTHER",
        removalNotes: "Moving to Ohio",
        resignationDateReceived: new Date("2026-10-29T00:00:00.000Z"),
        resignationMethod: "EMAIL",
      });
      const plain = mockMembership({ id: "m-plain", VRCNUM: "V-PLAIN", seatNumber: 2 });
      mockCommitteeWithMemberships(
        mockCommittee({ memberships: [reported, plain] }),
        [reported, plain],
      );
    };

    it("lists the report for a Leader without the Admin-only details, and flags the roster row", async () => {
      leaderSession();
      leaderJurisdictions([{ cityTown: "Test City", legDistrict: 1 }]);
      seedReported();

      const body = await getDetail();

      expect(body.pendingExitReports).toEqual([
        {
          membershipId: "m-reported",
          voterRecordId: "V-REP",
          firstName: "Rita",
          middleInitial: "Q",
          lastName: "Reported",
          suffixName: "JR",
          seatNumber: 1,
          kind: "RESIGNATION",
          reportedAt: REPORTED_AT.toISOString(),
          isOwnReport: true,
          complete: true,
          letter: null,
          replacement: null,
        },
      ]);
      const rows = body.rows.filter((r) => r.occupant !== null);
      expect(rows.map((r) => [r.occupant?.VRCNUM, r.occupant?.pendingExitReport])).toEqual([
        ["V-REP", { kind: "RESIGNATION", reportedAt: REPORTED_AT.toISOString() }],
        ["V-PLAIN", undefined],
      ]);
      // Still seated and counted, and counted as pending.
      expect(body.rollup.filled).toBe(2);
      expect(body.rollup.pendingCount).toBe(1);
      const query = membershipFindManyCalls().find(
        (c) => c.where?.exitReportedAt !== undefined,
      );
      expect(query?.where).toEqual({
        committeeListId: 1,
        termId: DEFAULT_ACTIVE_TERM_ID,
        status: "ACTIVE",
        exitReportedAt: { not: null },
      });
    });

    it("counts a pending Exit Report and a Submission as two pending items", async () => {
      adminSession();
      const reported = mockMembership({
        id: "m-reported",
        VRCNUM: "V-REP",
        status: "ACTIVE",
        seatNumber: 1,
        exitReportedAt: REPORTED_AT,
        exitReportedKind: "REMOVAL",
        exitReportedById: LEADER_USER_ID,
        removalReason: "OTHER",
      });
      const submitted = mockMembership({
        id: "m-submitted",
        VRCNUM: "V-SUB",
        status: "SUBMITTED",
      });
      mockCommitteeWithMemberships(
        mockCommittee({ memberships: [reported] }),
        [reported, submitted],
      );

      const body = await getDetail();

      expect(body.pending).toHaveLength(1);
      expect(body.pendingExitReports).toHaveLength(1);
      expect(body.rollup.pendingCount).toBe(2);
    });

    it("adds the reporter, reason, notes and resignation details for Admin", async () => {
      adminSession();
      seedReported();

      const body = await getDetail();

      expect(body.pendingExitReports[0]).toMatchObject({
        isOwnReport: false,
        reportedBy: { id: LEADER_USER_ID, name: "Lee Leader" },
        removalReason: "OTHER",
        removalNotes: "Moving to Ohio",
        resignationDateReceived: "2026-10-29",
        resignationMethod: "EMAIL",
      });
    });
  });

  // -------------------------------------------------------------------------
  // PII
  // -------------------------------------------------------------------------
  describe("PII gating", () => {
    it("serializes no contact, notes, warnings, actor names or voter ids in history for a Leader", async () => {
      leaderSession();
      leaderJurisdictions([{ cityTown: "Test City", legDistrict: 1 }]);
      const { active, removed, pending } = seedRichCommittee();
      getAuditLogMock(prismaMock).findMany.mockResolvedValue([
        mockAuditRow({
          id: "a-3",
          action: "MEMBER_SUBMITTED",
          entityId: pending.id,
          afterValue: { status: "SUBMITTED" },
          metadata: {
            subject: { memberName: "Pat Pending", voterRecordId: "V-PENDING" },
          },
        }),
        mockAuditRow({
          id: "a-2",
          action: "MEMBER_REMOVED",
          entityId: removed.id,
          afterValue: {
            status: "REMOVED",
            removalReason: "MOVED_OUT_OF_DISTRICT",
            removalNotes: "Moved to Florida",
          },
          metadata: { source: "manual" },
        }),
        mockAuditRow({
          id: "a-1",
          action: "MEMBER_REJECTED",
          entityId: active.id,
          afterValue: {
            status: "REJECTED",
            rejectionNote: "Committee already full",
            meetingRecordId: "meeting-1",
          },
          metadata: { reason: "capacity" },
        }),
      ]);
      getMeetingRecordMock(prismaMock).findMany.mockResolvedValue([
        {
          id: "meeting-1",
          meetingDate: new Date("2025-05-01T00:00:00.000Z"),
          meetingType: "EXECUTIVE_COMMITTEE",
          notes: "Executive session notes",
        },
      ]);

      const body = await getDetail();

      expect(body.rows[0]?.occupant?.VRCNUM).toBe("V-ACTIVE");
      expect(body.rows[0]?.contact).toBeUndefined();
      expect(body.petitionContext).toBeUndefined();
      expect(jsonKeys(body.pending[0])).not.toContain("contact");
      expect(jsonKeys(body.pending[0])).not.toContain("requestNotes");
      expect(jsonKeys(body.pending[0])).not.toContain("eligibilityWarnings");
      expect(jsonKeys(body.pending[0])).not.toContain("submittedBy");

      expect(body.history.events.map((e) => e.kind)).toEqual([
        "submitted",
        "removed",
        "rejected",
      ]);
      for (const event of body.history.events) {
        expect(event.actor).toEqual({ role: PrivilegeLevel.Admin });
        expect(jsonKeys(event.member)).not.toContain("voterRecordId");
      }
      const [rejected] = eventsOfKind(body, "rejected");
      expect(rejected?.meeting).toEqual({
        id: "meeting-1",
        meetingDate: "2025-05-01",
        meetingType: "EXECUTIVE_COMMITTEE",
      });
      expect(jsonKeys(rejected)).not.toContain("rejectionNote");
      expect(jsonKeys(rejected)).not.toContain("systemReason");
      const [removedEvent] = eventsOfKind(body, "removed");
      expect(jsonKeys(removedEvent)).not.toContain("reason");
      expect(jsonKeys(removedEvent)).not.toContain("notes");

      const serialized = JSON.stringify(body);
      for (const pii of PII_STRINGS) {
        expect(serialized).not.toContain(pii);
      }
      // The petition query is never issued for a Leader.
      expect(
        membershipFindManyCalls().some(
          (c) => c.where?.membershipType === "PETITIONED",
        ),
      ).toBe(false);
    });

    it("would expose only contact to a Leader if the contact policy were widened", async () => {
      leaderSession();
      leaderJurisdictions([{ cityTown: "Test City", legDistrict: 1 }]);
      const { removed } = seedRichCommittee();
      getAuditLogMock(prismaMock).findMany.mockResolvedValue([
        mockAuditRow({
          id: "a-1",
          action: "MEMBER_REMOVED",
          entityId: removed.id,
          afterValue: {
            status: "REMOVED",
            removalReason: "MOVED_OUT_OF_DISTRICT",
            removalNotes: "Moved to Florida",
          },
          metadata: { source: "manual" },
        }),
      ]);
      jest.mocked(canSeeMemberContact).mockReturnValueOnce(true);

      const body = await getDetail();

      expect(body.rows[0]?.contact?.phone).toBe("585-555-0100");
      expect(body.pending[0]?.contact?.phone).toBe("585-555-0199");
      expect(jsonKeys(body)).not.toContain("petitionContext");
      for (const key of ["submittedBy", "requestNotes", "eligibilityWarnings"]) {
        expect(jsonKeys(body.pending[0])).not.toContain(key);
      }
      for (const key of ["reportedBy", "removalReason", "removalNotes"]) {
        expect(jsonKeys(body.pendingExitReports[0])).not.toContain(key);
      }
      const [removedEvent] = eventsOfKind(body, "removed");
      expect(removedEvent?.actor).toEqual({ role: PrivilegeLevel.Admin });
      expect(jsonKeys(removedEvent)).not.toContain("reason");
      expect(jsonKeys(removedEvent)).not.toContain("notes");
    });

    it("serializes no petition outcome, vote, or primary-date data for a Leader; a win shows as a plain activation", async () => {
      leaderSession();
      leaderJurisdictions([{ cityTown: "Test City", legDistrict: 1 }]);
      const winner = mockMembership({
        id: "m-won",
        VRCNUM: "V-WON",
        seatNumber: 2,
        membershipType: "PETITIONED",
        petitionSeatNumber: 2,
        petitionPrimaryDate: new Date("2024-06-25T00:00:00.000Z"),
        petitionVoteCount: 120,
        firstName: "Win",
        lastName: "Ner",
      });
      const loser = mockMembership({
        id: "m-lost",
        VRCNUM: "V-LOST",
        status: "PETITIONED_LOST",
        membershipType: "PETITIONED",
        petitionSeatNumber: 2,
        petitionPrimaryDate: new Date("2024-06-25T00:00:00.000Z"),
        petitionVoteCount: 47,
        firstName: "Lou",
        lastName: "Lost",
      });
      const tied = mockMembership({
        id: "m-tie",
        VRCNUM: "V-TIE",
        status: "PETITIONED_TIE",
        membershipType: "PETITIONED",
        firstName: "Tia",
        lastName: "Tie",
      });
      const all = [winner, loser, tied];
      mockCommitteeWithMemberships(
        mockCommittee({
          seats: [mockSeat({ seatNumber: 1 }), mockSeat({ seatNumber: 2 })],
          memberships: all,
        }),
        all,
      );
      const recorded = (
        id: string,
        entityId: string,
        outcome: string,
        status: string,
        voteCount: number,
        seatNumber: number | null,
      ) =>
        mockAuditRow({
          id,
          action: "PETITION_RECORDED",
          entityId,
          afterValue: { status, seatNumber },
          metadata: {
            source: "petition_outcome",
            outcome,
            seatNumber: 2,
            voteCount,
            resultingStatus: status,
          },
        });
      getAuditLogMock(prismaMock).findMany.mockResolvedValue([
        recorded("a-5", tied.id, "TIE", "PETITIONED_TIE", 33, null),
        recorded("a-4", loser.id, "LOST", "PETITIONED_LOST", 47, null),
        mockAuditRow({
          id: "a-3",
          action: "MEMBER_ACTIVATED",
          entityId: winner.id,
          afterValue: { status: "ACTIVE", seatNumber: 2 },
          metadata: {
            source: "petition_outcome",
            petitionSeatNumber: 2,
            petitionOutcome: "WON",
            petitionVoteCount: 120,
            subject: { memberName: "Win Ner", voterRecordId: "V-WON" },
          },
        }),
        recorded("a-2", winner.id, "WON", "ACTIVE", 120, 2),
        // Undo-compensated outcome: also petition data, also hidden.
        mockAuditRow({
          id: "a-1",
          action: "PETITION_RECORDED",
          entityId: loser.id,
          afterValue: { status: "PETITIONED_LOST", seatNumber: null },
          metadata: { source: "discrepancy_undo" },
        }),
        ...(["PETITION_CORRECTED", "PETITION_REOPENED"] as const).map((action) =>
          mockAuditRow({
            id: action,
            action,
            entityId: loser.id,
            afterValue: { voteCount: 47 },
            metadata: { outcome: "LOST", voteCount: 47 },
          }),
        ),
      ]);

      const body = await getDetail();

      expect(body.history.events).toEqual([
        {
          id: "a-3",
          kind: "activated",
          at: "2025-06-01T12:00:00.000Z",
          actor: { role: PrivilegeLevel.Admin },
          member: { name: "Win Ner", seatNumber: 2 },
          source: "other",
        },
      ]);
      expect(body.petitionContext).toBeUndefined();

      const serialized = JSON.stringify(body);
      for (const forbidden of [
        "petition_outcome",
        "outcome",
        "voteCount",
        "VoteCount",
        "primaryDate",
        "PrimaryDate",
        "petitionContext",
        "reversed",
        // Outcome values as JSON strings (not substrings of names/ids).
        '"WON"',
        '"LOST"',
        '"TIE"',
        '"won"',
        '"lost"',
        '"tie"',
        "120",
        "47",
        "33",
        "2024-06-25",
      ]) {
        expect(serialized).not.toContain(forbidden);
      }
    });

    it("includes contact (submissionMetadata first), petition context and Admin-only history fields for Admin", async () => {
      adminSession();
      const { active, removed } = seedRichCommittee();
      const winner = mockMembership({
        id: "m-won",
        VRCNUM: "V-WON",
        seatNumber: 2,
        membershipType: "PETITIONED",
        petitionSeatNumber: 2,
        petitionPrimaryDate: new Date("2024-06-25T00:00:00.000Z"),
        petitionVoteCount: 120,
      });
      mockCommitteeWithMemberships(
        mockCommittee({
          seats: [mockSeat({ seatNumber: 1 }), mockSeat({ seatNumber: 2 })],
          memberships: [active, removed, winner],
        }),
        [active, removed, winner],
      );
      getAuditLogMock(prismaMock).findMany.mockResolvedValue([
        mockAuditRow({
          id: "a-1",
          action: "MEMBER_REMOVED",
          entityId: removed.id,
          userName: "Staff Member",
          afterValue: {
            status: "REMOVED",
            removalReason: "MOVED_OUT_OF_DISTRICT",
            removalNotes: "Moved to Florida",
          },
          metadata: {
            source: "manual",
            subject: {
              memberName: "Rob Removed",
              voterRecordId: "V-REMOVED",
              seatNumber: 2,
            },
          },
        }),
      ]);

      const body = await getDetail();

      expect(body.rows[0]?.contact).toEqual({
        email: "leader@example.com",
        phone: "585-555-0100",
      });
      expect(body.petitionContext).toEqual([
        {
          id: "m-won",
          voterRecordId: "V-WON",
          voter: {
            VRCNUM: "V-WON",
            firstName: "Jane",
            middleInitial: "Q",
            lastName: "Doe",
            suffixName: "JR",
          },
          seatNumber: 2,
          petitionSeatNumber: 2,
          status: "ACTIVE",
          petitionPrimaryDate: "2024-06-25",
          petitionVoteCount: 120,
        },
      ]);
      const petitionQuery = membershipFindManyCalls().find(
        (c) => c.where?.membershipType === "PETITIONED",
      );
      expect(petitionQuery?.where).toEqual({
        membershipType: "PETITIONED",
        OR: [
          { petitionSeatNumber: { not: null } },
          { status: { in: ["PETITIONED_LOST", "PETITIONED_TIE"] } },
        ],
        termId: DEFAULT_ACTIVE_TERM_ID,
        committeeListId: 1,
      });

      const [removedEvent] = eventsOfKind(body, "removed");
      expect(removedEvent).toEqual({
        id: "a-1",
        kind: "removed",
        at: "2025-06-01T12:00:00.000Z",
        actor: { role: PrivilegeLevel.Admin, name: "Staff Member" },
        member: {
          name: "Rob Removed",
          seatNumber: 2,
          voterRecordId: "V-REMOVED",
        },
        source: "manual",
        reason: "MOVED_OUT_OF_DISTRICT",
        notes: "Moved to Florida",
      });
    });
  });

  // -------------------------------------------------------------------------
  // History
  // -------------------------------------------------------------------------
  describe("history", () => {
    it("reads a replacement's outgoing member from the submission's audit row, and names the incoming member on a resignation (ticket 09)", async () => {
      adminSession();
      const incoming = mockMembership({
        id: "m-in",
        VRCNUM: "V-IN",
        seatNumber: 1,
        firstName: "Ivy",
        lastName: "In",
        // Left over on a decided submission; nothing reads it any more.
        submissionMetadata: { removeMemberId: "V-STALE" },
      });
      const outgoing = mockMembership({
        id: "m-out",
        VRCNUM: "V-OUT",
        status: "RESIGNED",
        firstName: "Olive",
        lastName: "Out",
      });
      const stale = mockMembership({ id: "m-stale", VRCNUM: "V-STALE", seatNumber: 2 });
      const all = [incoming, outgoing, stale];
      mockCommitteeWithMemberships(mockCommittee({ memberships: all }), all);
      getAuditLogMock(prismaMock).findMany.mockResolvedValue([
        mockAuditRow({
          id: "a-2",
          action: "MEMBER_RESIGNED",
          entityId: outgoing.id,
          timestamp: new Date("2026-11-05T00:00:00.000Z"),
          afterValue: {
            status: "RESIGNED",
            resignationDateReceived: "2026-10-28",
            resignationMethod: "EMAIL",
          },
          metadata: { reason: "replacement", replacementMembershipId: incoming.id },
        }),
        mockAuditRow({
          id: "a-1",
          action: "MEMBER_SUBMITTED",
          entityId: incoming.id,
          timestamp: new Date("2026-11-01T00:00:00.000Z"),
          afterValue: { status: "SUBMITTED" },
          metadata: { removeMemberId: "V-OUT" },
        }),
      ]);

      const body = await getDetail();

      const [submitted] = eventsOfKind(body, "submitted");
      expect(submitted?.replacementFor).toMatchObject({
        name: "Olive Q Out JR",
        voterRecordId: "V-OUT",
      });
      const [resigned] = eventsOfKind(body, "resigned");
      expect(resigned?.replacedBy).toMatchObject({ name: "Ivy Q In JR", voterRecordId: "V-IN" });
    });

    const member = (
      id: string,
      VRCNUM: string,
      seatNumber: number | null = null,
    ) =>
      mockMembership({
        id,
        VRCNUM,
        seatNumber,
        firstName: "Cur",
        lastName: "Rent",
      });

    it("queries audit rows by entityType + membership ids, newest first, limit + 1", async () => {
      adminSession();
      const a = member("m-a", "V-A");
      const b = member("m-b", "V-B");
      mockCommitteeWithMemberships(mockCommittee({ memberships: [a, b] }), [
        a,
        b,
      ]);

      await getDetail();

      expect(getAuditLogMock(prismaMock).findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            entityType: "CommitteeMembership",
            entityId: { in: ["m-a", "m-b"] },
            action: {
              in: [
                "MEMBER_SUBMITTED",
                "MEMBER_REJECTED",
                "MEMBER_CONFIRMED",
                "MEMBER_ACTIVATED",
                "MEMBER_RESIGNED",
                "MEMBER_REMOVED",
                "MEMBER_EXIT_REPORTED",
                "MEMBER_EXIT_REPORT_REJECTED",
                "PETITION_RECORDED",
                "PETITION_CORRECTED",
                "PETITION_REOPENED",
              ],
            },
          },
          orderBy: [{ timestamp: "desc" }, { id: "desc" }],
          take: COMMITTEE_DETAIL_HISTORY_LIMIT + 1,
        }),
      );
    });

    it("leaves petition results out of a Leader's audit query", async () => {
      leaderSession();
      leaderJurisdictions([{ cityTown: "Test City", legDistrict: null }]);
      const a = member("m-a", "V-A");
      mockCommitteeWithMemberships(mockCommittee({ memberships: [a] }), [a]);

      await getDetail();

      const queries = getAuditLogMock(prismaMock).findMany.mock.calls.map(
        ([args]) => args as Prisma.AuditLogFindManyArgs,
      );
      const actions = requestedActions(
        queries.find((q) => q.where?.entityType === "CommitteeMembership")!,
      );
      expect(actions).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/^PETITION_/)]),
      );
      expect(actions).toContain("MEMBER_ACTIVATED");
    });

    it("skips the audit query and returns an empty history when the committee has no memberships", async () => {
      adminSession();
      mockCommitteeWithMemberships(mockCommittee({}), []);
      const body = await getDetail();
      expect(body.history).toEqual({ events: [], hasMore: false });
      expect(getAuditLogMock(prismaMock).findMany).not.toHaveBeenCalled();
    });

    it("assembles submission, confirmation (collapsing ACTIVATED), resignation, removal and petition outcome", async () => {
      adminSession();
      const incoming = member("m-in", "V-IN", 1);
      const outgoing = mockMembership({
        id: "m-out",
        VRCNUM: "V-OUT",
        status: "REMOVED",
        firstName: "Olive",
        lastName: "Out",
        submissionMetadata: null,
      });
      const resigned = mockMembership({
        id: "m-res",
        VRCNUM: "V-RES",
        status: "RESIGNED",
        firstName: "Ray",
        lastName: "Resigned",
      });
      const loser = mockMembership({
        id: "m-lost",
        VRCNUM: "V-LOST",
        status: "PETITIONED_LOST",
        membershipType: "PETITIONED",
        petitionSeatNumber: 3,
        petitionPrimaryDate: new Date("2024-06-25T00:00:00.000Z"),
        firstName: "Lou",
        lastName: "Lost",
      });
      incoming.submissionMetadata = {
        requestNotes: "Replacement please",
      };
      const all = [incoming, outgoing, resigned, loser];
      mockCommitteeWithMemberships(
        mockCommittee({
          seats: [1, 2, 3].map((seatNumber) => mockSeat({ seatNumber })),
          memberships: all,
        }),
        all,
      );
      const t = (iso: string) => new Date(iso);
      getAuditLogMock(prismaMock).findMany.mockResolvedValue([
        mockAuditRow({
          id: "a-7",
          action: "PETITION_RECORDED",
          entityId: loser.id,
          timestamp: t("2025-07-01T00:00:00.000Z"),
          afterValue: { status: "PETITIONED_LOST", seatNumber: null },
          metadata: {
            source: "petition_outcome",
            outcome: "LOST",
            seatNumber: 3,
            primaryDate: "2024-06-25T00:00:00.000Z",
            voteCount: 40,
            subject: { memberName: "Lou Lost", voterRecordId: "V-LOST" },
          },
        }),
        mockAuditRow({
          id: "a-6",
          action: "MEMBER_ACTIVATED",
          entityId: loser.id,
          timestamp: t("2025-07-01T00:00:00.000Z"),
          afterValue: { status: "ACTIVE", seatNumber: 3 },
          metadata: { source: "petition_outcome" },
        }),
        mockAuditRow({
          id: "a-5",
          action: "MEMBER_RESIGNED",
          entityId: resigned.id,
          timestamp: t("2025-06-15T00:00:00.000Z"),
          afterValue: {
            status: "RESIGNED",
            resignationDateReceived: "2025-06-10",
            resignationMethod: "EMAIL",
            resignationReason: "OTHER",
            removalReason: "OTHER",
            removalNotes: "Family reasons",
          },
          metadata: {
            subject: { memberName: "Ray Resigned", voterRecordId: "V-RES" },
          },
        }),
        mockAuditRow({
          id: "a-4",
          action: "MEMBER_ACTIVATED",
          entityId: incoming.id,
          timestamp: t("2025-06-01T00:00:00.000Z"),
          afterValue: {
            status: "ACTIVE",
            membershipType: "APPOINTED",
            seatNumber: 1,
            meetingRecordId: "meeting-1",
          },
          metadata: {
            meetingRecordId: "meeting-1",
            subject: {
              memberName: "Ivy In",
              voterRecordId: "V-IN",
              seatNumber: 1,
            },
          },
        }),
        mockAuditRow({
          id: "a-3",
          action: "MEMBER_CONFIRMED",
          entityId: incoming.id,
          timestamp: t("2025-06-01T00:00:00.000Z"),
          afterValue: {
            status: "CONFIRMED",
            membershipType: "APPOINTED",
            seatNumber: 1,
            meetingRecordId: "meeting-1",
          },
          metadata: {
            meetingRecordId: "meeting-1",
            subject: {
              memberName: "Ivy In",
              voterRecordId: "V-IN",
              seatNumber: 1,
            },
          },
        }),
        mockAuditRow({
          id: "a-2",
          action: "MEMBER_REMOVED",
          entityId: outgoing.id,
          timestamp: t("2025-06-01T00:00:00.000Z"),
          afterValue: { status: "REMOVED", removalReason: "OTHER" },
          metadata: {
            reason: "replacement",
            replacementMembershipId: incoming.id,
            subject: {
              memberName: "Olive Q Out JR",
              voterRecordId: "V-OUT",
              seatNumber: 1,
            },
          },
        }),
        mockAuditRow({
          id: "a-1",
          action: "MEMBER_SUBMITTED",
          entityId: incoming.id,
          timestamp: t("2025-05-01T00:00:00.000Z"),
          userRole: PrivilegeLevel.Leader,
          userName: "Lee Leader",
          afterValue: { status: "SUBMITTED" },
          // Pre-2026-06-20 row: no metadata.subject — name comes from the current row.
          // The outgoing member is on the audit row (backfilled by the ticket 09
          // migration from the submission's old submissionMetadata.removeMemberId).
          metadata: { removeMemberId: "V-OUT" },
        }),
      ]);
      getMeetingRecordMock(prismaMock).findMany.mockResolvedValue([
        {
          id: "meeting-1",
          meetingDate: new Date("2025-06-01T00:00:00.000Z"),
          meetingType: "EXECUTIVE_COMMITTEE",
          notes: null,
        },
      ]);

      const body = await getDetail();

      expect(body.history.hasMore).toBe(false);
      expect(body.history.events.map((e) => [e.id, e.kind])).toEqual([
        ["a-7", "petition_outcome"],
        ["a-5", "resigned"],
        ["a-3", "confirmed"],
        ["a-2", "removed"],
        ["a-1", "submitted"],
      ]);
      expect(getMeetingRecordMock(prismaMock).findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: ["meeting-1"] } } }),
      );

      const [petition] = eventsOfKind(body, "petition_outcome");
      expect(petition).toMatchObject({
        outcome: "lost",
        seatNumber: 3,
        primaryDate: "2024-06-25",
        voteCount: 40,
        source: "petition_outcome",
        member: { name: "Lou Lost", voterRecordId: "V-LOST" },
      });
      expect(jsonKeys(petition)).not.toContain("reversed");

      const [resignedEvent] = eventsOfKind(body, "resigned");
      expect(resignedEvent).toMatchObject({
        effectiveDate: "2025-06-10",
        method: "EMAIL",
        reason: "OTHER",
        notes: "Family reasons",
        source: "manual",
      });

      const [confirmed] = eventsOfKind(body, "confirmed");
      expect(confirmed).toMatchObject({
        membershipType: "APPOINTED",
        source: "meeting",
        member: { name: "Ivy In", seatNumber: 1 },
        meeting: {
          id: "meeting-1",
          meetingDate: "2025-06-01",
          meetingType: "EXECUTIVE_COMMITTEE",
          notes: null,
        },
      });

      const [removedEvent] = eventsOfKind(body, "removed");
      expect(removedEvent).toMatchObject({
        reason: "OTHER",
        member: { name: "Olive Q Out JR", seatNumber: 1 },
        // Linked members resolve from the current row, not the audit subject.
        replacedBy: { name: "Cur Q Rent JR", seatNumber: 1, voterRecordId: "V-IN" },
      });

      const [submitted] = eventsOfKind(body, "submitted");
      expect(submitted).toMatchObject({
        actor: { role: PrivilegeLevel.Leader, name: "Lee Leader" },
        member: { name: "Cur Q Rent JR", seatNumber: null, voterRecordId: "V-IN" },
        requestNotes: "Replacement please",
        replacementFor: { name: "Olive Q Out JR", voterRecordId: "V-OUT" },
      });
    });

    it("emits a standalone activated event for a direct Admin add and flags bulk-import removals", async () => {
      adminSession();
      const a = member("m-a", "V-A", 1);
      mockCommitteeWithMemberships(mockCommittee({ memberships: [a] }), [a]);
      getAuditLogMock(prismaMock).findMany.mockResolvedValue([
        mockAuditRow({
          id: "a-2",
          action: "MEMBER_REMOVED",
          entityId: a.id,
          afterValue: { status: "REMOVED", removalReason: "OTHER" },
          metadata: {
            source: "bulk_import_sync",
            reason: "not_in_import_file",
          },
        }),
        mockAuditRow({
          id: "a-1",
          action: "MEMBER_ACTIVATED",
          entityId: a.id,
          afterValue: { status: "ACTIVE", seatNumber: 1 },
          metadata: {
            overrideReason: "Chair approved",
            bypassedReasons: ["PARTY_MISMATCH"],
          },
        }),
      ]);

      const body = await getDetail();

      expect(body.history.events.map((e) => [e.kind, e.source])).toEqual([
        ["removed", "bulk_import_sync"],
        ["activated", "manual"],
      ]);
      const [activated] = eventsOfKind(body, "activated");
      expect(activated).toMatchObject({ overrideReason: "Chair approved" });
    });

    it("shows exit reports, rejections and confirmations, with reasons Admin-only", async () => {
      const a = member("m-a", "V-A", 1);
      const rows = [
        mockAuditRow({
          id: "a-3",
          action: "MEMBER_RESIGNED",
          entityId: a.id,
          afterValue: { status: "RESIGNED", removalReason: "OTHER" },
          metadata: { source: "exit_report", reportedById: "leader-1" },
        }),
        {
          ...mockAuditRow({
            id: "a-2",
            action: "MEMBER_EXIT_REPORT_REJECTED",
            entityId: a.id,
            afterValue: { status: "ACTIVE" },
            metadata: { rejectionNote: "No letter received" },
          }),
          beforeValue: { status: "ACTIVE", exitReportedKind: "REMOVAL" },
        },
        mockAuditRow({
          id: "a-1",
          action: "MEMBER_EXIT_REPORTED",
          entityId: a.id,
          userRole: PrivilegeLevel.Leader,
          afterValue: {
            status: "ACTIVE",
            exitReportedKind: "REMOVAL",
            removalReason: "DECEASED",
            removalNotes: "Obituary in the paper",
          },
        }),
      ];

      adminSession();
      mockCommitteeWithMemberships(mockCommittee({ memberships: [a] }), [a]);
      serveAuditRows(rows);
      const admin = await getDetail();
      expect(admin.history.events).toMatchObject([
        { kind: "resigned", source: "exit_report" },
        { kind: "exit_report_rejected", exitKind: "REMOVAL", rejectionNote: "No letter received" },
        {
          kind: "exit_reported",
          exitKind: "REMOVAL",
          reason: "DECEASED",
          notes: "Obituary in the paper",
          actor: { role: PrivilegeLevel.Leader },
        },
      ]);

      jest.clearAllMocks();
      leaderSession();
      leaderJurisdictions([{ cityTown: "Test City", legDistrict: 1 }]);
      mockCommitteeWithMemberships(mockCommittee({ memberships: [a] }), [a]);
      serveAuditRows(rows);
      const leader = await getDetail();
      const [rejected] = eventsOfKind(leader, "exit_report_rejected");
      const [reported] = eventsOfKind(leader, "exit_reported");
      expect(rejected).toMatchObject({ exitKind: "REMOVAL" });
      expect(reported).toMatchObject({ exitKind: "REMOVAL" });
      const serialized = JSON.stringify(leader);
      for (const adminOnly of ["No letter received", "DECEASED", "Obituary in the paper"]) {
        expect(serialized).not.toContain(adminOnly);
      }
    });

    it("marks an undo-compensated petition outcome as reversed and derives the outcome from status", async () => {
      adminSession();
      const a = member("m-a", "V-A");
      mockCommitteeWithMemberships(mockCommittee({ memberships: [a] }), [a]);
      getAuditLogMock(prismaMock).findMany.mockResolvedValue([
        mockAuditRow({
          id: "a-1",
          action: "PETITION_RECORDED",
          entityId: a.id,
          afterValue: { status: "PETITIONED_TIE", seatNumber: null },
          metadata: { source: "discrepancy_undo" },
        }),
      ]);

      const body = await getDetail();

      const [petition] = eventsOfKind(body, "petition_outcome");
      expect(petition).toMatchObject({
        outcome: "tie",
        reversed: true,
        source: "discrepancy_undo",
      });
    });

    describe("petition outcome reads only its own audit row", () => {
      /** Re-added after an earlier cycle: the row now holds the 2026 petition. */
      const readded = () =>
        mockMembership({
          id: "m-re",
          VRCNUM: "V-RE",
          status: "ACTIVE",
          membershipType: "PETITIONED",
          seatNumber: 4,
          petitionSeatNumber: 4,
          petitionPrimaryDate: new Date("2026-06-23T00:00:00.000Z"),
          firstName: "Rhea",
          lastName: "Added",
        });

      it.each(["2024-06-25", "2024-06-25T00:00:00.000Z"])("shows the earlier cycle's primary date and seat from the event's metadata, saved as %s", async (primaryDate) => {
        adminSession();
        const m = readded();
        mockCommitteeWithMemberships(mockCommittee({ memberships: [m] }), [m]);
        getAuditLogMock(prismaMock).findMany.mockResolvedValue([
          mockAuditRow({
            id: "a-old",
            action: "PETITION_RECORDED",
            entityId: m.id,
            timestamp: new Date("2024-06-30T00:00:00.000Z"),
            afterValue: { status: "PETITIONED_LOST", seatNumber: null },
            metadata: {
              source: "petition_outcome",
              outcome: "LOST",
              seatNumber: 2,
              primaryDate,
              voteCount: 12,
            },
          }),
        ]);

        const body = await getDetail();

        const [petition] = eventsOfKind(body, "petition_outcome");
        expect(petition).toMatchObject({
          outcome: "lost",
          seatNumber: 2,
          primaryDate: "2024-06-25",
        });
      });

      it.each(["2025-06-10", "2025-06-10T00:00:00.000Z"])("gives the day a resignation was received, saved as %s, as a plain day", async (resignationDateReceived) => {
        adminSession();
        const m = readded();
        mockCommitteeWithMemberships(mockCommittee({ memberships: [m] }), [m]);
        getAuditLogMock(prismaMock).findMany.mockResolvedValue([
          mockAuditRow({
            id: "a-old",
            action: "MEMBER_RESIGNED",
            entityId: m.id,
            afterValue: { status: "RESIGNED", resignationDateReceived },
          }),
        ]);

        const body = await getDetail();

        const [resigned] = eventsOfKind(body, "resigned");
        expect(resigned?.effectiveDate).toBe("2025-06-10");
      });

      it("omits primary date and seat the audit row did not record, never using the membership row", async () => {
        adminSession();
        const m = readded();
        mockCommitteeWithMemberships(mockCommittee({ memberships: [m] }), [m]);
        getAuditLogMock(prismaMock).findMany.mockResolvedValue([
          mockAuditRow({
            id: "a-old",
            action: "PETITION_RECORDED",
            entityId: m.id,
            timestamp: new Date("2024-06-30T00:00:00.000Z"),
            afterValue: { status: "PETITIONED_LOST", seatNumber: null },
            metadata: { source: "petition_outcome", outcome: "LOST" },
          }),
        ]);

        const body = await getDetail();

        const [petition] = eventsOfKind(body, "petition_outcome");
        expect(petition).toMatchObject({
          outcome: "lost",
          seatNumber: null,
          primaryDate: null,
        });
      });

      it("drops a primary date that is not a valid date rather than guessing", async () => {
        adminSession();
        const m = readded();
        mockCommitteeWithMemberships(mockCommittee({ memberships: [m] }), [m]);
        getAuditLogMock(prismaMock).findMany.mockResolvedValue([
          mockAuditRow({
            id: "a-old",
            action: "PETITION_RECORDED",
            entityId: m.id,
            afterValue: { status: "PETITIONED_LOST", seatNumber: null },
            metadata: {
              source: "petition_outcome",
              outcome: "LOST",
              primaryDate: "not a date",
            },
          }),
        ]);

        const body = await getDetail();

        const [petition] = eventsOfKind(body, "petition_outcome");
        expect(petition?.primaryDate).toBeNull();
      });
    });

    it("sets hasMore and truncates to the limit when more rows exist", async () => {
      adminSession();
      const a = member("m-a", "V-A");
      mockCommitteeWithMemberships(mockCommittee({ memberships: [a] }), [a]);
      getAuditLogMock(prismaMock).findMany.mockResolvedValue(
        Array.from({ length: COMMITTEE_DETAIL_HISTORY_LIMIT + 1 }, (_, i) =>
          mockAuditRow({
            id: `a-${String(i)}`,
            action: "MEMBER_ACTIVATED",
            entityId: a.id,
            afterValue: { status: "ACTIVE", seatNumber: 1 },
          }),
        ),
      );

      const body = await getDetail();

      expect(body.history.hasMore).toBe(true);
      expect(body.history.events).toHaveLength(COMMITTEE_DETAIL_HISTORY_LIMIT);
    });

    describe("limit counts events, not audit rows", () => {
      const at = (minutesAgo: number) =>
        new Date(Date.UTC(2025, 6, 1, 12, 0) - minutesAgo * 60_000);
      const pad = (n: number) => String(n).padStart(3, "0");

      /** A plain Admin add: one ACTIVATED row, one event. */
      const activation = (n: number, entityId: string) =>
        mockAuditRow({
          id: `act-${pad(n)}`,
          action: "MEMBER_ACTIVATED",
          entityId,
          timestamp: at(n),
          afterValue: { status: "ACTIVE", seatNumber: 1 },
        });

      /** An accept: CONFIRMED + ACTIVATED at one timestamp, one event. */
      const accept = (n: number, entityId: string) => {
        const meeting = { meetingRecordId: "meeting-1" };
        return [
          mockAuditRow({
            id: `acc-${pad(n)}-a`,
            action: "MEMBER_CONFIRMED",
            entityId,
            timestamp: at(n),
            afterValue: { status: "CONFIRMED", seatNumber: 1, ...meeting },
            metadata: meeting,
          }),
          mockAuditRow({
            id: `acc-${pad(n)}-b`,
            action: "MEMBER_ACTIVATED",
            entityId,
            timestamp: at(n),
            afterValue: { status: "ACTIVE", seatNumber: 1, ...meeting },
            metadata: meeting,
          }),
        ];
      };

      const petition = (n: number, entityId: string) =>
        mockAuditRow({
          id: `pet-${pad(n)}`,
          action: "PETITION_RECORDED",
          entityId,
          timestamp: at(n),
          afterValue: { status: "PETITIONED_LOST", seatNumber: null },
          metadata: { source: "petition_outcome", outcome: "LOST" },
        });

      it("gives a Leader every non-petition event when petition rows fill the newest rows", async () => {
        leaderSession();
        leaderJurisdictions([{ cityTown: "Test City", legDistrict: null }]);
        const a = member("m-a", "V-A", 1);
        mockCommitteeWithMemberships(mockCommittee({ memberships: [a] }), [a]);
        serveAuditRows([
          ...Array.from({ length: 55 }, (_, i) => petition(i, a.id)),
          ...Array.from({ length: 5 }, (_, i) => activation(100 + i, a.id)),
        ]);

        const body = await getDetail();

        expect(body.history.events.map((e) => e.kind)).toEqual(
          Array(5).fill("activated"),
        );
        expect(body.history.hasMore).toBe(false);
      });

      it("fills a Leader's page to the limit past petition rows and reports more", async () => {
        leaderSession();
        leaderJurisdictions([{ cityTown: "Test City", legDistrict: null }]);
        const a = member("m-a", "V-A", 1);
        mockCommitteeWithMemberships(mockCommittee({ memberships: [a] }), [a]);
        serveAuditRows([
          ...Array.from({ length: 55 }, (_, i) => petition(i, a.id)),
          ...Array.from({ length: 60 }, (_, i) => activation(100 + i, a.id)),
        ]);

        const body = await getDetail();

        expect(body.history.events).toHaveLength(
          COMMITTEE_DETAIL_HISTORY_LIMIT,
        );
        expect(body.history.events[0]?.id).toBe("act-100");
        expect(body.history.hasMore).toBe(true);
      });

      it("counts an Admin accept pair as one event toward the limit", async () => {
        adminSession();
        const a = member("m-a", "V-A", 1);
        mockCommitteeWithMemberships(mockCommittee({ memberships: [a] }), [a]);
        serveAuditRows(
          Array.from({ length: 30 }, (_, i) => accept(i, a.id)).flat(),
        );

        const body = await getDetail();

        expect(body.history.events).toHaveLength(30);
        expect(new Set(body.history.events.map((e) => e.kind))).toEqual(
          new Set(["confirmed"]),
        );
        expect(body.history.hasMore).toBe(false);
      });

      it("returns exactly the limit of accept events and reports more when they continue", async () => {
        adminSession();
        const a = member("m-a", "V-A", 1);
        mockCommitteeWithMemberships(mockCommittee({ memberships: [a] }), [a]);
        serveAuditRows(
          Array.from({ length: 60 }, (_, i) => accept(i, a.id)).flat(),
        );

        const body = await getDetail();

        const ids = body.history.events.map((e) => e.id);
        expect(ids).toHaveLength(COMMITTEE_DETAIL_HISTORY_LIMIT);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids[0]).toBe("acc-000-a");
        expect(ids.at(-1)).toBe(
          `acc-${pad(COMMITTEE_DETAIL_HISTORY_LIMIT - 1)}-a`,
        );
        expect(body.history.hasMore).toBe(true);
      });

      it("reports no more when only event-less rows remain past the limit", async () => {
        adminSession();
        const a = member("m-a", "V-A", 1);
        mockCommitteeWithMemberships(mockCommittee({ memberships: [a] }), [a]);
        // 50 events, then one accept's ACTIVATED half alone (no event of its own).
        const [, orphanActivated] = accept(999, a.id);
        serveAuditRows([
          ...Array.from({ length: COMMITTEE_DETAIL_HISTORY_LIMIT }, (_, i) =>
            activation(i, a.id),
          ),
          ...(orphanActivated ? [orphanActivated] : []),
        ]);

        const body = await getDetail();

        expect(body.history.events).toHaveLength(
          COMMITTEE_DETAIL_HISTORY_LIMIT,
        );
        expect(body.history.hasMore).toBe(false);
      });
    });
  });
});
