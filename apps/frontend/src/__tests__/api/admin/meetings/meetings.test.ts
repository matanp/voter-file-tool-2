/**
 * SRS 2.4 — API tests for Meeting Record + Bulk Decision workflow.
 */

import {
  POST as createMeeting,
  GET as listMeetings,
} from "~/app/api/admin/meetings/route";
import { GET as getSubmissions } from "~/app/api/admin/meetings/[meetingId]/submissions/route";
import { POST as bulkDecisions } from "~/app/api/admin/meetings/[meetingId]/decisions/route";
import { MEMBER_CHANGED_MESSAGE } from "~/app/api/lib/exitReportAccess";
import type { MeetingSubmission } from "~/lib/validations/committee";
import { PrivilegeLevel, type Prisma } from "@prisma/client";
import {
  createMockSession,
  createMockRequest,
  createMockGovernanceConfig,
  createMockMembership,
  expectErrorResponse,
  expectAuditLogCreate,
  expectAnyDate,
  expectMembershipUpdate,
  getMembershipMock,
  getAuditLogMock,
  getMeetingRecordMock,
  resolvesTo,
  setupEligibilityPass,
  stubActiveMemberCount,
  stubMembershipRows,
} from "../../../utils/testUtils";
import {
  mockAuthSession,
  prismaMock,
  rawQueryMock,
} from "../../../utils/mocks";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MEETING_ID = "meeting-test-001";

function createMockMeetingRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: MEETING_ID,
    meetingDate: new Date("2024-06-15"),
    meetingType: "EXECUTIVE_COMMITTEE",
    notes: "Test meeting notes",
    createdById: "test-user-id",
    createdAt: new Date("2024-06-15T10:00:00Z"),
    ...overrides,
  };
}

function routeContext(meetingId: string) {
  return { params: Promise.resolve({ meetingId }) };
}

// ---------------------------------------------------------------------------
// POST /api/admin/meetings — Create Meeting
// ---------------------------------------------------------------------------

describe("POST /api/admin/meetings", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
    );
    getMeetingRecordMock(prismaMock).create.mockResolvedValue(
      createMockMeetingRecord(),
    );
    getAuditLogMock(prismaMock).create.mockResolvedValue({});
  });

  it("creates a meeting and returns 201", async () => {
    const body = {
      meetingDate: "2024-06-15",
      meetingType: "EXECUTIVE_COMMITTEE",
      notes: "Test meeting",
    };
    const response = await createMeeting(createMockRequest(body));
    expect(response.status).toBe(201);

    const json = (await response.json()) as { meeting: unknown };
    expect(json.meeting).toMatchObject({
      id: MEETING_ID,
      meetingDate: "2024-06-15",
    });

    expect(getMeetingRecordMock(prismaMock).create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          meetingDate: new Date("2024-06-15T00:00:00.000Z"),
          meetingType: "EXECUTIVE_COMMITTEE",
          createdById: "test-user-id",
        }) as unknown,
      }) as unknown,
    );
  });

  it("logs MEETING_CREATED audit event", async () => {
    const body = { meetingDate: "2024-06-15" };
    await createMeeting(createMockRequest(body));

    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
      expectAuditLogCreate({
        action: "MEETING_CREATED",
        afterValue: expect.objectContaining({
          meetingDate: "2024-06-15",
        }) as unknown as { meetingDate: string },
      }),
    );
  });

  it("returns 422 on invalid payload (missing date)", async () => {
    const body = { notes: "No date" };
    const response = await createMeeting(createMockRequest(body));
    await expectErrorResponse(response, 422, "Invalid request data");
  });

  it("returns 422 on invalid meeting date string", async () => {
    const body = { meetingDate: "not-a-date" };
    const response = await createMeeting(createMockRequest(body));
    await expectErrorResponse(response, 422, "Invalid request data");
  });

  it("returns 401 when not authenticated", async () => {
    mockAuthSession(null);
    const body = { meetingDate: "2024-06-15" };
    const response = await createMeeting(createMockRequest(body));
    await expectErrorResponse(response, 401, "Please log in");
  });

  it("returns 403 when non-admin", async () => {
    mockAuthSession(
      createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Leader },
      }),
    );
    const body = { meetingDate: "2024-06-15" };
    const response = await createMeeting(createMockRequest(body));
    await expectErrorResponse(
      response,
      403,
      "User does not have sufficient privilege",
    );
  });
});

// ---------------------------------------------------------------------------
// GET /api/admin/meetings — List Meetings
// ---------------------------------------------------------------------------

describe("GET /api/admin/meetings", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
    );
  });

  it("returns paginated meetings with counts", async () => {
    const mockMeeting = {
      ...createMockMeetingRecord(),
      _count: { memberships: 3 },
      createdBy: { name: "Admin", email: "admin@test.com" },
    };
    getMeetingRecordMock(prismaMock).findMany.mockResolvedValue([mockMeeting]);
    getMeetingRecordMock(prismaMock).count.mockResolvedValue(1);

    const req = createMockRequest({}, {}, { method: "GET" });
    const response = await listMeetings(req);
    expect(response.status).toBe(200);

    const json = (await response.json()) as {
      meetings: Array<{
        id: string;
        meetingDate: string;
        membershipCount: number;
      }>;
      total: number;
    };
    expect(json.meetings).toHaveLength(1);
    expect(json.meetings[0]!.id).toBe(MEETING_ID);
    expect(json.meetings[0]!.meetingDate).toBe("2024-06-15");
    expect(json.meetings[0]!.membershipCount).toBe(3);
    expect(json.total).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// GET /api/admin/meetings/[meetingId]/submissions
// ---------------------------------------------------------------------------

describe("GET /api/admin/meetings/[meetingId]/submissions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
    );
    getMeetingRecordMock(prismaMock).findUnique.mockResolvedValue(
      createMockMeetingRecord(),
    );
  });

  it("returns SUBMITTED memberships for the active term", async () => {
    const mockSubmission = {
      ...createMockMembership({ status: "SUBMITTED" }),
      voterRecord: {
        VRCNUM: "TEST123456",
        firstName: "John",
        lastName: "Doe",
        middleInitial: null,
        suffixName: null,
      },
      committeeList: {
        id: 1,
        cityTown: "Test City",
        legDistrict: 1,
        electionDistrict: 1,
      },
    };
    getMembershipMock(prismaMock).findMany.mockResolvedValue([mockSubmission]);

    const req = createMockRequest({}, {}, { method: "GET" });
    const response = await getSubmissions(req, routeContext(MEETING_ID));
    expect(response.status).toBe(200);

    const json = (await response.json()) as {
      submissions: Array<{ id: string; voterRecordId: string }>;
    };
    expect(json.submissions).toHaveLength(1);
    expect(json.submissions[0]!.voterRecordId).toBe("TEST123456");
  });

  it("returns who each candidate replaces, the notes and the warnings, without contact details", async () => {
    const voterRecord = {
      VRCNUM: "TEST123456",
      firstName: "John",
      lastName: "Doe",
      middleInitial: null,
      suffixName: null,
    };
    const committeeList = {
      id: 1,
      cityTown: "Test City",
      legDistrict: 1,
      electionDistrict: 1,
    };
    const warning = { code: "RECENT_RESIGNATION", message: "Resigned recently" };
    const replacement = {
      ...createMockMembership({
        id: "m-replacement",
        status: "SUBMITTED",
        submissionMetadata: {
          requestNotes: "Agreed at the LD meeting",
          eligibilityWarnings: [warning],
          email: "private@example.com",
          phone: "585-555-0123",
        },
      }),
      voterRecord,
      committeeList,
      replacedMember: {
        voterRecord: {
          VRCNUM: "TEST000003",
          firstName: "Sam",
          lastName: "Seated",
        },
      },
    };
    const plainAdd = {
      ...createMockMembership({
        id: "m-add",
        status: "SUBMITTED",
        submissionMetadata: null,
      }),
      voterRecord,
      committeeList,
      replacedMember: null,
    };
    getMembershipMock(prismaMock).findMany.mockResolvedValue([
      replacement,
      plainAdd,
    ]);

    const response = await getSubmissions(
      createMockRequest({}, {}, { method: "GET" }),
      routeContext(MEETING_ID),
    );
    const body = await response.text();
    const json = JSON.parse(body) as { submissions: MeetingSubmission[] };

    expect(json.submissions).toMatchObject([
      {
        id: "m-replacement",
        replaces: { voterRecordId: "TEST000003", name: "Sam Seated" },
        requestNotes: "Agreed at the LD meeting",
        eligibilityWarnings: [warning],
      },
      {
        id: "m-add",
        replaces: null,
        requestNotes: null,
        eligibilityWarnings: [],
      },
    ]);
    expect(body).not.toContain("private@example.com");
    expect(body).not.toContain("585-555-0123");
  });

  it("returns 404 for non-existent meeting", async () => {
    getMeetingRecordMock(prismaMock).findUnique.mockResolvedValue(null);

    const req = createMockRequest({}, {}, { method: "GET" });
    const response = await getSubmissions(req, routeContext("bad-id"));
    await expectErrorResponse(response, 404, "Meeting not found");
  });
});

// ---------------------------------------------------------------------------
// POST /api/admin/meetings/[meetingId]/decisions — Bulk Decisions
// ---------------------------------------------------------------------------

describe("POST /api/admin/meetings/[meetingId]/decisions", () => {
  const MEMBERSHIP_ID = "membership-test-id-001";

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
    );
    getMeetingRecordMock(prismaMock).findUnique.mockResolvedValue(
      createMockMeetingRecord(),
    );
    setupEligibilityPass(prismaMock);
    prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
      createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
    );
    stubMembershipRows(prismaMock, [
      createMockMembership({ id: MEMBERSHIP_ID, status: "SUBMITTED" }),
    ]);
    getMembershipMock(prismaMock).update.mockResolvedValue({});
    getMembershipMock(prismaMock).updateMany.mockResolvedValue({ count: 1 });
    getMembershipMock(prismaMock).findMany.mockResolvedValue([]);
    getMembershipMock(prismaMock).count.mockResolvedValue(2);
    getAuditLogMock(prismaMock).create.mockResolvedValue({});
    prismaMock.$queryRaw.mockResolvedValue([] as never);
    (prismaMock.seat as { count: jest.Mock }).count = jest
      .fn()
      .mockResolvedValue(4);
    (prismaMock.seat as { findMany: jest.Mock }).findMany = jest
      .fn()
      .mockResolvedValue([
        { seatNumber: 1 },
        { seatNumber: 2 },
        { seatNumber: 3 },
        { seatNumber: 4 },
      ]);
  });

  it("confirms a membership: sets ACTIVE, assigns seat, logs audit events", async () => {
    const body = {
      decisions: [{ membershipId: MEMBERSHIP_ID, decision: "confirm" }],
    };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext(MEETING_ID),
    );
    expect(response.status).toBe(200);

    const json = (await response.json()) as {
      results: Array<{
        membershipId: string;
        decision: string;
        success: boolean;
      }>;
    };
    expect(json.results).toHaveLength(1);
    expect(json.results[0]!.success).toBe(true);
    expect(json.results[0]!.decision).toBe("confirm");

    // Verify membership update
    expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: MEMBERSHIP_ID },
        data: expect.objectContaining({
          status: "ACTIVE",
          confirmedAt: expectAnyDate(),
          activatedAt: expectAnyDate(),
          meetingRecordId: MEETING_ID,
          membershipType: "APPOINTED",
        }) as unknown,
      }) as unknown,
    );

    // Verify audit events: MEMBER_CONFIRMED + MEMBER_ACTIVATED
    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
      expectAuditLogCreate({ action: "MEMBER_CONFIRMED" }),
    );
    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
      expectAuditLogCreate({ action: "MEMBER_ACTIVATED" }),
    );
  });

  it("rejects a membership: sets REJECTED with rejectionNote", async () => {
    const body = {
      decisions: [
        {
          membershipId: MEMBERSHIP_ID,
          decision: "reject",
          rejectionNote: "Not eligible",
        },
      ],
    };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext(MEETING_ID),
    );
    expect(response.status).toBe(200);

    const json = (await response.json()) as {
      results: Array<{
        membershipId: string;
        decision: string;
        success: boolean;
      }>;
    };
    expect(json.results[0]!.success).toBe(true);
    expect(json.results[0]!.decision).toBe("reject");

    expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
      expectMembershipUpdate(
        {
          status: "REJECTED",
          rejectionNote: "Not eligible",
          meetingRecordId: MEETING_ID,
        },
        { id: MEMBERSHIP_ID, status: "SUBMITTED" },
      ),
    );

    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
      expectAuditLogCreate({ action: "MEMBER_REJECTED" }),
    );
  });

  it("returns error for non-SUBMITTED membership (422-level)", async () => {
    getMembershipMock(prismaMock).findUnique.mockResolvedValue(
      createMockMembership({ id: MEMBERSHIP_ID, status: "ACTIVE" }),
    );

    const body = {
      decisions: [{ membershipId: MEMBERSHIP_ID, decision: "confirm" }],
    };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext(MEETING_ID),
    );
    expect(response.status).toBe(200);

    const json = (await response.json()) as {
      results: Array<{ success: boolean; error?: string }>;
    };
    expect(json.results[0]!.success).toBe(false);
    expect(json.results[0]!.error).toContain("ACTIVE");
    expect(json.results[0]!.error).toContain("expected SUBMITTED");
  });

  it("returns capacity error and auto-rejects when committee is full", async () => {
    getMembershipMock(prismaMock).count.mockImplementation(async () => {
      const callCount = getMembershipMock(prismaMock).count.mock.calls.length;
      // validateEligibility pre-check: under capacity; service tx: at capacity
      return callCount <= 1 ? 2 : 4;
    });

    const body = {
      decisions: [{ membershipId: MEMBERSHIP_ID, decision: "confirm" }],
    };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext(MEETING_ID),
    );
    expect(response.status).toBe(200);

    const json = (await response.json()) as {
      results: Array<{
        success: boolean;
        error?: string;
        autoRejected?: boolean;
      }>;
    };
    expect(json.results[0]!.success).toBe(false);
    expect(json.results[0]!.error).toContain("capacity");
    expect(json.results[0]!.autoRejected).toBe(true);
    expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: MEMBERSHIP_ID },
        data: expect.objectContaining({
          status: "REJECTED",
          rejectionNote: "Committee already full",
        }) as unknown,
      }) as unknown,
    );
  });

  it("confirms replacement request when committee is at capacity", async () => {
    // The outgoing half: an Exit Report paired with the candidate (ticket 09).
    const replacementTarget = createMockMembership({
      id: "membership-target-id-002",
      voterRecordId: "OLD_MEMBER_ID",
      status: "ACTIVE",
      seatNumber: 2,
      exitReportedAt: new Date("2026-10-30T15:04:05.678Z"),
      exitReportedKind: "REMOVAL",
      removalReason: "OTHER",
      replacementMembershipId: MEMBERSHIP_ID,
    });
    stubMembershipRows(prismaMock, [
      createMockMembership({ id: MEMBERSHIP_ID, status: "SUBMITTED" }),
      replacementTarget,
    ]);
    stubActiveMemberCount(prismaMock, 4, replacementTarget.id);

    const body = {
      decisions: [{ membershipId: MEMBERSHIP_ID, decision: "confirm" }],
    };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext(MEETING_ID),
    );
    expect(response.status).toBe(200);

    const json = (await response.json()) as {
      results: Array<{ success: boolean }>;
    };
    expect(json.results[0]!.success).toBe(true);
  });

  it("fails a confirm whose pairing is gone once the locks are held, leaving the candidate pending", async () => {
    stubActiveMemberCount(prismaMock, 4, "membership-target-id-002");
    const queryRaw = rawQueryMock("$queryRaw").mockResolvedValue([]);
    const locksBefore = queryRaw.mock.calls.length;
    prismaMock.committeeMembership.findUnique.mockImplementation((args) =>
      resolvesTo(
        args.where.id === MEMBERSHIP_ID
          ? createMockMembership({ id: MEMBERSHIP_ID, status: "SUBMITTED" })
          : // The batch has locked its committees; the confirm hasn't locked anything yet.
            queryRaw.mock.calls.length <= locksBefore + 1
            ? createMockMembership({ id: "membership-target-id-002", status: "ACTIVE" })
            : null,
      ),
    );

    const response = await bulkDecisions(
      createMockRequest({
        decisions: [{ membershipId: MEMBERSHIP_ID, decision: "confirm" }],
      }),
      routeContext(MEETING_ID),
    );

    expect(await response.json()).toEqual({
      results: [
        {
          membershipId: MEMBERSHIP_ID,
          decision: "confirm",
          success: false,
          error: MEMBER_CHANGED_MESSAGE,
        },
      ],
    });
    expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
  });

  it("fails only the item whose paired report changed, rolling back just its writes", async () => {
    const outgoingId = "membership-target-id-002";
    const plainId = "membership-plain-003";
    stubMembershipRows(prismaMock, [
      createMockMembership({ id: MEMBERSHIP_ID, status: "SUBMITTED" }),
      createMockMembership({ id: plainId, voterRecordId: "PLAIN", status: "SUBMITTED" }),
      createMockMembership({
        id: outgoingId,
        voterRecordId: "OLD_MEMBER_ID",
        status: "ACTIVE",
        exitReportedAt: new Date("2026-10-30T15:04:05.678Z"),
        exitReportedById: "leader-1",
        exitReportedKind: "REMOVAL",
        removalReason: "OTHER",
        replacementMembershipId: MEMBERSHIP_ID,
      }),
    ]);
    prismaMock.committeeMembership.updateMany.mockImplementation((args) =>
      resolvesTo<Prisma.BatchPayload>({
        count: args.where?.id === outgoingId ? 0 : 1,
      }),
    );
    const executeRaw = rawQueryMock("$executeRaw").mockResolvedValue(0);

    const body = {
      decisions: [
        { membershipId: MEMBERSHIP_ID, decision: "reject" },
        { membershipId: plainId, decision: "reject" },
      ],
    };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext(MEETING_ID),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      results: [
        {
          membershipId: MEMBERSHIP_ID,
          decision: "reject",
          success: false,
          error: MEMBER_CHANGED_MESSAGE,
        },
        { membershipId: plainId, decision: "reject", success: true },
      ],
    });
    // The first item's candidate rejection is undone by its savepoint; the
    // second item's is released and kept.
    const statements = executeRaw.mock.calls.map((call: unknown[]) =>
      (call[0] as TemplateStringsArray).join("?"),
    );
    expect(statements).toEqual([
      "SAVEPOINT item_savepoint",
      "ROLLBACK TO SAVEPOINT item_savepoint",
      "RELEASE SAVEPOINT item_savepoint",
      "SAVEPOINT item_savepoint",
      "RELEASE SAVEPOINT item_savepoint",
    ]);
    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledTimes(1);
    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
      expectAuditLogCreate({ action: "MEMBER_REJECTED", entityId: plainId }),
    );
  });

  it("returns notSubmitted error on reject when membership already transitioned", async () => {
    getMembershipMock(prismaMock).findUnique.mockResolvedValue(
      createMockMembership({ id: MEMBERSHIP_ID, status: "SUBMITTED" }),
    );
    prismaMock.committeeMembership.update.mockRejectedValueOnce(
      Object.assign(new Error("Record to update not found."), { code: "P2025" }),
    );

    const body = {
      decisions: [{ membershipId: MEMBERSHIP_ID, decision: "reject" }],
    };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext(MEETING_ID),
    );
    expect(response.status).toBe(200);

    const json = (await response.json()) as {
      results: Array<{ success: boolean; error?: string }>;
    };
    expect(json.results[0]!.success).toBe(false);
    expect(json.results[0]!.error).toContain("SUBMITTED");
  });

  it("blocks confirmation when eligibility fails at decision time", async () => {
    (
      prismaMock as { voterRecord: { findUnique: jest.Mock } }
    ).voterRecord.findUnique.mockResolvedValue(null);

    const body = {
      decisions: [{ membershipId: MEMBERSHIP_ID, decision: "confirm" }],
    };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext(MEETING_ID),
    );
    expect(response.status).toBe(200);

    const json = (await response.json()) as {
      results: Array<{ success: boolean; error?: string }>;
    };
    expect(json.results[0]!.success).toBe(false);
    expect(json.results[0]!.error).toContain("NOT_REGISTERED");
    expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
  });

  it("returns 404 when meeting does not exist", async () => {
    getMeetingRecordMock(prismaMock).findUnique.mockResolvedValue(null);

    const body = {
      decisions: [{ membershipId: MEMBERSHIP_ID, decision: "confirm" }],
    };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext("bad-meeting"),
    );
    await expectErrorResponse(response, 404, "Meeting not found");
  });

  it("returns 422 on invalid payload (empty decisions)", async () => {
    const body = { decisions: [] };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext(MEETING_ID),
    );
    await expectErrorResponse(response, 422, "Invalid request data");
  });

  it("returns 422 on duplicate membershipIds", async () => {
    const body = {
      decisions: [
        { membershipId: MEMBERSHIP_ID, decision: "confirm" },
        { membershipId: MEMBERSHIP_ID, decision: "reject" },
      ],
    };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext(MEETING_ID),
    );
    await expectErrorResponse(response, 422, "Invalid request data");
  });

  it("handles mixed confirm and reject in single batch", async () => {
    const MEMBERSHIP_ID_2 = "membership-test-id-002";
    stubMembershipRows(prismaMock, [
      createMockMembership({ id: MEMBERSHIP_ID, status: "SUBMITTED" }),
      createMockMembership({ id: MEMBERSHIP_ID_2, status: "SUBMITTED" }),
    ]);

    const body = {
      decisions: [
        { membershipId: MEMBERSHIP_ID, decision: "confirm" },
        {
          membershipId: MEMBERSHIP_ID_2,
          decision: "reject",
          rejectionNote: "Not eligible",
        },
      ],
    };
    const response = await bulkDecisions(
      createMockRequest(body),
      routeContext(MEETING_ID),
    );
    expect(response.status).toBe(200);

    const json = (await response.json()) as {
      results: Array<{
        membershipId: string;
        decision: string;
        success: boolean;
      }>;
    };
    expect(json.results).toHaveLength(2);
    expect(json.results.every((r) => r.success)).toBe(true);
  });
});
