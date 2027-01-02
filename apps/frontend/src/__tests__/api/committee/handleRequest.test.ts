import { POST } from "~/app/api/committee/handleRequest/route";
import { MEMBER_CHANGED_MESSAGE } from "~/app/api/lib/exitReportAccess";
import {
  Prisma,
  PrivilegeLevel,
  type CommitteeMembership,
  type MembershipStatus,
} from "@prisma/client";
import {
  createMockSession,
  createMockRequest,
  expectSuccessResponse,
  expectErrorResponse,
  createMockGovernanceConfig,
  createMockMembership,
  createMockVoterRecord,
  expectMembershipUpdate,
  expectMembershipExitWrite,
  expectAuditLogCreate,
  expectAnyDateForUpdate,
  getMembershipMock,
  getAuditLogMock,
  getMeetingRecordMock,
  setupEligibilityPass,
  setupMembershipAuditSubjectMocks,
  stubActiveMemberCount,
  stubMembershipRows,
  resolvesTo,
  createAuthTestSuite,
  type AuthTestConfig,
} from "../../utils/testUtils";
import {
  mockAuthSession,
  prismaMock,
  rawQueryMock,
} from "../../utils/mocks";

const createMockHandleRequestData = (overrides = {}) => ({
  membershipId: "membership-test-id-001",
  acceptOrReject: "accept" as const,
  meetingRecordId: "meeting-test-001",
  ...overrides,
});

describe("/api/committee/handleRequest", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getMeetingRecordMock(prismaMock).findUnique.mockResolvedValue({
      id: "meeting-test-001",
    });
  });

  describe("POST /api/committee/handleRequest", () => {
    it("should successfully accept a SUBMITTED membership request", async () => {
      const mockRequestData = createMockHandleRequestData({
        acceptOrReject: "accept",
      });
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupEligibilityPass(prismaMock);
      stubMembershipRows(prismaMock, [
        createMockMembership({ status: "SUBMITTED" }),
      ]);
      getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
      );
      getMembershipMock(prismaMock).count.mockResolvedValue(2);
      getMembershipMock(prismaMock).update.mockResolvedValue(
        createMockMembership({ status: "ACTIVE" }),
      );

      const response = await POST(createMockRequest(mockRequestData));

      await expectSuccessResponse(
        response,
        { message: "Request accepted" },
        200,
      );
      expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
        expectMembershipUpdate(
          {
            status: "ACTIVE",
            meetingRecordId: "meeting-test-001",
            confirmedAt: expectAnyDateForUpdate(),
            activatedAt: expectAnyDateForUpdate(),
            membershipType: "APPOINTED",
            seatNumber: 1,
          },
          { id: "membership-test-id-001" },
        ),
      );
    });

    it("returns 409 when rejecting a replacement whose paired report changed", async () => {
      const mockRequestData = createMockHandleRequestData({
        acceptOrReject: "reject",
      });
      const reportedAt = new Date("2026-10-30T15:04:05.678Z");
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupMembershipAuditSubjectMocks(prismaMock);
      stubMembershipRows(prismaMock, [
        createMockMembership({
          id: "membership-test-id-001",
          status: "SUBMITTED",
        }),
        createMockMembership({
          id: "membership-target-id-002",
          voterRecordId: "OLD_MEMBER_ID",
          status: "ACTIVE",
          exitReportedAt: reportedAt,
          exitReportedById: "leader-1",
          exitReportedKind: "REMOVAL",
          removalReason: "OTHER",
          replacementMembershipId: "membership-test-id-001",
        }),
      ]);
      prismaMock.committeeMembership.updateMany.mockImplementation((args) =>
        resolvesTo<Prisma.BatchPayload>({
          count: args.where?.id === "membership-target-id-002" ? 0 : 1,
        }),
      );

      const response = await POST(createMockRequest(mockRequestData));

      await expectErrorResponse(response, 409, MEMBER_CHANGED_MESSAGE);
      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
    });

    it("should successfully reject a SUBMITTED membership request", async () => {
      const mockRequestData = createMockHandleRequestData({
        acceptOrReject: "reject",
      });
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupMembershipAuditSubjectMocks(prismaMock);
      stubMembershipRows(prismaMock, [
        createMockMembership({ status: "SUBMITTED" }),
      ]);

      const response = await POST(createMockRequest(mockRequestData));

      await expectSuccessResponse(
        response,
        { message: "Request rejected" },
        200,
      );
      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipUpdate(
          {
            status: "REJECTED",
            rejectedAt: expectAnyDateForUpdate(),
          },
          { id: "membership-test-id-001", status: "SUBMITTED" },
        ),
      );
      // Reject should not check governance config or capacity
      expect(
        prismaMock.committeeGovernanceConfig.findFirst,
      ).not.toHaveBeenCalled();
    });

    it("should record the paired Exit Report's exit when accepting a replacement", async () => {
      const mockRequestData = createMockHandleRequestData({
        acceptOrReject: "accept",
      });
      const submittedMembership = createMockMembership({
        id: "membership-test-id-001",
        status: "SUBMITTED",
      });
      // The outgoing half: an Exit Report paired with the candidate (ticket 09).
      const replacementTargetMembership = createMockMembership({
        id: "membership-target-id-002",
        voterRecordId: "OLD_MEMBER_ID",
        status: "ACTIVE",
        seatNumber: 2,
        exitReportedAt: new Date("2026-10-30T15:04:05.678Z"),
        exitReportedById: "leader-1",
        exitReportedKind: "REMOVAL",
        removalReason: "OTHER",
        removalNotes: "Replacement request",
        replacementMembershipId: "membership-test-id-001",
      });

      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupEligibilityPass(prismaMock);
      stubMembershipRows(prismaMock, [
        submittedMembership,
        replacementTargetMembership,
      ]);
      getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
      );
      getMembershipMock(prismaMock).count.mockResolvedValue(2);
      getMembershipMock(prismaMock).update.mockResolvedValue(
        createMockMembership({ status: "ACTIVE" }),
      );

      const response = await POST(createMockRequest(mockRequestData));

      await expectSuccessResponse(
        response,
        { message: "Request accepted" },
        200,
      );
      expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
        expectMembershipExitWrite("membership-target-id-002", {
          status: "REMOVED",
          removalReason: "OTHER",
        }),
      );
      expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
        expectMembershipUpdate(
          {
            status: "ACTIVE",
            membershipType: "APPOINTED",
          },
          { id: "membership-test-id-001" },
        ),
      );
    });

    it("should return 500 when replacement removal audit write fails", async () => {
      const mockRequestData = createMockHandleRequestData({
        acceptOrReject: "accept",
      });
      const submittedMembership = createMockMembership({
        id: "membership-test-id-001",
        status: "SUBMITTED",
      });
      // The outgoing half: an Exit Report paired with the candidate (ticket 09).
      const replacementTargetMembership = createMockMembership({
        id: "membership-target-id-002",
        voterRecordId: "OLD_MEMBER_ID",
        status: "ACTIVE",
        seatNumber: 2,
        exitReportedAt: new Date("2026-10-30T15:04:05.678Z"),
        exitReportedById: "leader-1",
        exitReportedKind: "REMOVAL",
        removalReason: "OTHER",
        removalNotes: "Replacement request",
        replacementMembershipId: "membership-test-id-001",
      });

      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupEligibilityPass(prismaMock);
      stubMembershipRows(prismaMock, [
        submittedMembership,
        replacementTargetMembership,
      ]);
      getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
      );
      getMembershipMock(prismaMock).count.mockResolvedValue(2);
      getMembershipMock(prismaMock).update.mockResolvedValue(
        createMockMembership({ status: "ACTIVE" }),
      );
      getAuditLogMock(prismaMock).create.mockRejectedValueOnce(
        new Error("Audit write failed"),
      );

      const response = await POST(createMockRequest(mockRequestData));

      await expectErrorResponse(response, 500, "Internal server error");
      expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
        expectMembershipExitWrite("membership-target-id-002", {
          status: "REMOVED",
          removalReason: "OTHER",
        }),
      );
      expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalledWith(
        expectMembershipUpdate(
          {
            status: "ACTIVE",
          },
          { id: "membership-test-id-001" },
        ),
      );
    });

    it("returns 409 and writes nothing when the paired report changed before the outgoing exit", async () => {
      const mockRequestData = createMockHandleRequestData({
        acceptOrReject: "accept",
      });
      const submittedMembership = createMockMembership({
        id: "membership-test-id-001",
        status: "SUBMITTED",
      });

      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupEligibilityPass(prismaMock);
      // The paired report was rejected or rewritten after the pairing was read.
      stubMembershipRows(prismaMock, [
        submittedMembership,
        createMockMembership({
          id: "membership-target-id-002",
          voterRecordId: "OLD_MEMBER_ID",
          status: "ACTIVE",
          exitReportedAt: new Date("2026-10-30T15:04:05.678Z"),
          exitReportedKind: "REMOVAL",
          removalReason: "OTHER",
          replacementMembershipId: "membership-test-id-001",
        }),
      ]);
      prismaMock.committeeMembership.update.mockRejectedValueOnce(
        Object.assign(new Error("Record to update not found."), {
          code: "P2025",
        }),
      );
      getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
      );
      getMembershipMock(prismaMock).count.mockResolvedValue(2);

      const response = await POST(createMockRequest(mockRequestData));

      await expectErrorResponse(response, 409, MEMBER_CHANGED_MESSAGE);
      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
      expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalledWith(
        expectMembershipUpdate(
          { status: "ACTIVE" },
          { id: "membership-test-id-001" },
        ),
      );
    });

    it("should accept replacement request when committee is at capacity (1.R.14)", async () => {
      const mockRequestData = createMockHandleRequestData({
        acceptOrReject: "accept",
      });
      const submittedMembership = createMockMembership({
        id: "membership-test-id-001",
        status: "SUBMITTED",
      });
      // The outgoing half: an Exit Report paired with the candidate (ticket 09).
      const replacementTargetMembership = createMockMembership({
        id: "membership-target-id-002",
        voterRecordId: "OLD_MEMBER_ID",
        status: "ACTIVE",
        seatNumber: 2,
        exitReportedAt: new Date("2026-10-30T15:04:05.678Z"),
        exitReportedById: "leader-1",
        exitReportedKind: "REMOVAL",
        removalReason: "OTHER",
        removalNotes: "Replacement request",
        replacementMembershipId: "membership-test-id-001",
      });

      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupEligibilityPass(prismaMock);
      stubActiveMemberCount(prismaMock, 4, "membership-target-id-002");
      stubMembershipRows(prismaMock, [
        submittedMembership,
        replacementTargetMembership,
      ]);
      getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
      );
      getMembershipMock(prismaMock).update.mockResolvedValue(
        createMockMembership({ status: "ACTIVE" }),
      );

      const response = await POST(createMockRequest(mockRequestData));

      // Should succeed because the replacement frees a seat
      await expectSuccessResponse(
        response,
        { message: "Request accepted" },
        200,
      );
      // Should remove the replacement target
      expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
        expectMembershipExitWrite("membership-target-id-002", {
          status: "REMOVED",
          removalReason: "OTHER",
        }),
      );
      // Should activate the new member
      expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
        expectMembershipUpdate(
          {
            status: "ACTIVE",
            membershipType: "APPOINTED",
          },
          { id: "membership-test-id-001" },
        ),
      );
    });

    it("returns 409 and leaves the candidate pending when the pairing is gone once the locks are held", async () => {
      const submitted = createMockMembership({
        id: "membership-test-id-001",
        status: "SUBMITTED",
      });
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupEligibilityPass(prismaMock);
      stubActiveMemberCount(prismaMock, 4, "membership-target-id-002");
      const queryRaw = rawQueryMock("$queryRaw").mockResolvedValue([]);
      prismaMock.committeeMembership.findUnique.mockImplementation((args) =>
        resolvesTo<CommitteeMembership | null>(
          args.where.id === submitted.id
            ? submitted
            : queryRaw.mock.calls.length === 0
              ? createMockMembership({ id: "membership-target-id-002", status: "ACTIVE" })
              : null,
        ),
      );

      const response = await POST(
        createMockRequest(createMockHandleRequestData({ acceptOrReject: "accept" })),
      );

      await expectErrorResponse(response, 409, MEMBER_CHANGED_MESSAGE);
      expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
    });

    it("should return 404 when membership is not found", async () => {
      const mockRequestData = createMockHandleRequestData();
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      getMembershipMock(prismaMock).findUnique.mockResolvedValue(null);

      const response = await POST(createMockRequest(mockRequestData));

      await expectErrorResponse(
        response,
        404,
        "Committee membership request not found",
      );
      expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
    });

    it("should return 400 when membership is not in SUBMITTED state", async () => {
      const mockRequestData = createMockHandleRequestData({
        acceptOrReject: "accept",
      });
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      stubMembershipRows(prismaMock, [
        createMockMembership({ status: "ACTIVE" }),
      ]);

      const response = await POST(createMockRequest(mockRequestData));

      await expectErrorResponse(
        response,
        400,
        "This membership is not in a pending (SUBMITTED) state",
      );
      expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
    });

    it("should return 422 INELIGIBLE when accepting and member is ACTIVE in another committee", async () => {
      const mockRequestData = createMockHandleRequestData({
        acceptOrReject: "accept",
      });
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupEligibilityPass(prismaMock);
      stubMembershipRows(prismaMock, [
        createMockMembership({ status: "SUBMITTED" }),
      ]);
      getMembershipMock(prismaMock).findFirst.mockResolvedValue(
        createMockMembership({ committeeListId: 999, status: "ACTIVE" }),
      );

      const response = await POST(createMockRequest(mockRequestData));

      await expectErrorResponse(response, 422, "INELIGIBLE");
      const body = (await response.json()) as { reasons?: string[] };
      expect(body.reasons).toContain("ALREADY_IN_ANOTHER_COMMITTEE");
      expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
    });

    describe("Admin override of an eligibility stop", () => {
      const setupPartyMismatch = () => {
        mockAuthSession(
          createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
        );
        setupEligibilityPass(prismaMock);
        prismaMock.voterRecord.findUnique.mockResolvedValue(
          createMockVoterRecord({ party: "REP" }),
        );
        stubMembershipRows(prismaMock, [
          createMockMembership({ status: "SUBMITTED" }),
        ]);
        prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
          createMockGovernanceConfig({ nonOverridableIneligibilityReasons: [] }),
        );
        getMembershipMock(prismaMock).update.mockResolvedValue(
          createMockMembership({ status: "ACTIVE" }),
        );
      };

      it("should refuse the request without an override", async () => {
        setupPartyMismatch();

        const response = await POST(
          createMockRequest(createMockHandleRequestData()),
        );

        expect(response.status).toBe(422);
        expect(await response.json()).toEqual({
          error: "INELIGIBLE",
          reasons: ["PARTY_MISMATCH"],
        });
        expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
      });

      it("should accept with an override and audit what it bypassed", async () => {
        setupPartyMismatch();

        const response = await POST(
          createMockRequest(
            createMockHandleRequestData({
              forceAdd: true,
              overrideReason: "Executive Committee approved",
            }),
          ),
        );

        await expectSuccessResponse(
          response,
          { message: "Request accepted" },
          200,
        );
        expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
          expectAuditLogCreate({
            action: "MEMBER_ACTIVATED",
            entityId: "membership-test-id-001",
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            metadata: expect.objectContaining({
              bypassedReasons: ["PARTY_MISMATCH"],
              overrideReason: "Executive Committee approved",
            }),
          }),
        );
      });
    });

    it("should return 422 INELIGIBLE on P2002 active-per-term conflict during accept", async () => {
      const mockRequestData = createMockHandleRequestData({
        acceptOrReject: "accept",
      });
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupEligibilityPass(prismaMock);
      stubMembershipRows(prismaMock, [
        createMockMembership({ status: "SUBMITTED" }),
      ]);
      getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
      );
      getMembershipMock(prismaMock).count.mockResolvedValue(0);
      rawQueryMock("$queryRaw").mockResolvedValue([]);
      getMembershipMock(prismaMock).update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unique constraint", {
          code: "P2002",
          clientVersion: "5.0.0",
          meta: { target: ["voterRecordId", "termId"] },
        }),
      );

      const response = await POST(createMockRequest(mockRequestData));

      await expectErrorResponse(response, 422, "INELIGIBLE");
      const body = (await response.json()) as { reasons?: string[] };
      expect(body.reasons).toContain("ALREADY_IN_ANOTHER_COMMITTEE");
    });

    it("should return 422 INELIGIBLE when committee is at capacity on accept", async () => {
      const mockRequestData = createMockHandleRequestData({
        acceptOrReject: "accept",
      });
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupEligibilityPass(prismaMock);
      stubMembershipRows(prismaMock, [
        createMockMembership({ status: "SUBMITTED" }),
      ]);
      getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
      );
      getMembershipMock(prismaMock).count.mockResolvedValue(4); // at capacity

      const response = await POST(createMockRequest(mockRequestData));

      await expectErrorResponse(response, 422, "INELIGIBLE");
      const body = (await response.json()) as { reasons?: string[] };
      expect(body.reasons).toContain("CAPACITY");
      expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
    });

    it("enforces capacity under concurrent accept requests", async () => {
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      setupEligibilityPass(prismaMock);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 2 }),
      );
      rawQueryMock("$queryRaw").mockResolvedValue([]);

      const membershipIds = ["m-conc-1", "m-conc-2", "m-conc-3", "m-conc-4"];
      const membershipStore = new Map(
        membershipIds.map((id, index) => [
          id,
          createMockMembership({
            id,
            voterRecordId: `VRC-CONC-${index + 1}`,
            committeeListId: 1,
            termId: "term-default-2024-2026",
            status: "SUBMITTED",
            seatNumber: null,
          }),
        ]),
      );

      let txQueue = Promise.resolve();
      (prismaMock.$transaction as jest.Mock).mockImplementation(
        async (arg: unknown): Promise<unknown> => {
          if (typeof arg !== "function") {
            return arg;
          }

          const run = txQueue.then(() =>
            (arg as (tx: typeof prismaMock) => Promise<unknown>)(prismaMock),
          );

          txQueue = run.then(
            () => undefined,
            () => undefined,
          );
          return run;
        },
      );

      prismaMock.committeeMembership.findUnique.mockImplementation(
        (args: Prisma.CommitteeMembershipFindUniqueArgs) => {
          const { id, voterRecordId_committeeListId_termId: composite } =
            args.where;
          // No replacement pairings in this scenario.
          const found =
            id !== undefined
              ? membershipStore.get(id)
              : composite === undefined
                ? undefined
                : Array.from(membershipStore.values()).find(
                    (membership) =>
                      membership.voterRecordId === composite.voterRecordId &&
                      membership.committeeListId === composite.committeeListId &&
                      membership.termId === composite.termId,
                  );
          return resolvesTo<CommitteeMembership | null>(found ?? null);
        },
      );
      getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
      getMembershipMock(prismaMock).count.mockImplementation(async () => {
        return Array.from(membershipStore.values()).filter(
          (membership) =>
            membership.committeeListId === 1 &&
            membership.termId === "term-default-2024-2026" &&
            membership.status === "ACTIVE",
        ).length;
      });
      getMembershipMock(prismaMock).findMany.mockImplementation(async () => {
        return Array.from(membershipStore.values())
          .filter((membership) => membership.status === "ACTIVE")
          .map((membership) => ({ seatNumber: membership.seatNumber }));
      });
      getMembershipMock(prismaMock).update.mockImplementation(
        async (args: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => {
          const existing = membershipStore.get(args.where.id);
          if (!existing) {
            throw new Error("Membership not found");
          }

          const updated = {
            ...existing,
            ...args.data,
            status: (args.data.status as MembershipStatus | undefined) ?? existing.status,
            seatNumber:
              (args.data.seatNumber as number | null | undefined) ??
              existing.seatNumber,
          };
          membershipStore.set(args.where.id, updated);
          return updated;
        },
      );

      const responses = await Promise.all(
        membershipIds.map((membershipId) =>
          POST(
            createMockRequest({
              membershipId,
              acceptOrReject: "accept",
              meetingRecordId: "meeting-test-001",
            }),
          ),
        ),
      );

      const outcomes = await Promise.all(
        responses.map(async (response) => ({
          status: response.status,
          body: (await response.json()) as Record<string, unknown>,
        })),
      );

      const acceptedCount = outcomes.filter(
        (outcome) => outcome.status === 200 && outcome.body.message === "Request accepted",
      ).length;
      const capacityRejectedCount = outcomes.filter(
        (outcome) =>
          outcome.status === 422 &&
          outcome.body.error === "INELIGIBLE" &&
          Array.isArray(outcome.body.reasons) &&
          outcome.body.reasons.includes("CAPACITY"),
      ).length;

      const activeInStore = Array.from(membershipStore.values()).filter(
        (membership) => membership.status === "ACTIVE",
      );
      const rejectedInStore = Array.from(membershipStore.values()).filter(
        (membership) => membership.status === "REJECTED",
      );

      expect(acceptedCount).toBe(2);
      expect(capacityRejectedCount).toBe(2);
      expect(activeInStore).toHaveLength(2);
      expect(rejectedInStore).toHaveLength(2);
    });

    it("should return 500 for database error", async () => {
      const mockRequestData = createMockHandleRequestData();
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      getMembershipMock(prismaMock).findUnique.mockRejectedValue(
        new Error("Database error"),
      );

      const response = await POST(createMockRequest(mockRequestData));

      await expectErrorResponse(response, 500, "Internal server error");
    });

    it("should return 422 when accepting without meetingRecordId", async () => {
      const mockRequestData = createMockHandleRequestData({
        meetingRecordId: undefined,
      });
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );

      const response = await POST(createMockRequest(mockRequestData));

      await expectErrorResponse(response, 422, "Invalid request data");
    });

    it("should return 422 when meetingRecordId is invalid", async () => {
      const mockRequestData = createMockHandleRequestData();
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      stubMembershipRows(prismaMock, [
        createMockMembership({ status: "SUBMITTED" }),
      ]);
      getMeetingRecordMock(prismaMock).findUnique.mockResolvedValue(null);

      const response = await POST(createMockRequest(mockRequestData));

      await expectErrorResponse(response, 422, "This meeting record no longer exists.");
    });

    // Audit log tests (SRS 1.5c)
    describe("Audit logging", () => {
      it("should log MEMBER_ACTIVATED audit event after accept", async () => {
        const mockRequestData = createMockHandleRequestData({
          acceptOrReject: "accept",
        });
        mockAuthSession(
          createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
        );
        setupEligibilityPass(prismaMock);
        stubMembershipRows(prismaMock, [
          createMockMembership({ status: "SUBMITTED" }),
        ]);
        getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
        prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
          createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
        );
        getMembershipMock(prismaMock).count.mockResolvedValue(2);
        getMembershipMock(prismaMock).update.mockResolvedValue(
          createMockMembership({ status: "ACTIVE" }),
        );

        await POST(createMockRequest(mockRequestData));

        expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
          expectAuditLogCreate({
            action: "MEMBER_ACTIVATED",
            entityType: "CommitteeMembership",
            entityId: "membership-test-id-001",
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            afterValue: expect.objectContaining({
              status: "ACTIVE",
              membershipType: "APPOINTED",
            }),
          }),
        );
      });

      it("should log MEMBER_REJECTED audit event after reject", async () => {
        const mockRequestData = createMockHandleRequestData({
          acceptOrReject: "reject",
        });
        mockAuthSession(
          createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
        );
        setupMembershipAuditSubjectMocks(prismaMock);
        stubMembershipRows(prismaMock, [
          createMockMembership({ status: "SUBMITTED" }),
        ]);
        getMembershipMock(prismaMock).updateMany.mockResolvedValue({ count: 1 });

        await POST(createMockRequest(mockRequestData));

        expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
          expectAuditLogCreate({
            action: "MEMBER_REJECTED",
            entityType: "CommitteeMembership",
            entityId: "membership-test-id-001",
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            afterValue: expect.objectContaining({ status: "REJECTED" }),
          }),
        );
      });

      it("should log MEMBER_REJECTED with capacity metadata when committee becomes full in tx", async () => {
        const mockRequestData = createMockHandleRequestData({
          acceptOrReject: "accept",
        });
        mockAuthSession(
          createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
        );
        setupEligibilityPass(prismaMock);
        stubMembershipRows(prismaMock, [
          createMockMembership({ status: "SUBMITTED" }),
        ]);
        getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
        prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
          createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
        );
        getMembershipMock(prismaMock).count
          .mockResolvedValueOnce(3) // validateEligibility: under capacity
          .mockResolvedValue(4); // tx: at capacity
        getMembershipMock(prismaMock).update.mockResolvedValue(
          createMockMembership({ status: "REJECTED" }),
        );

        await POST(createMockRequest(mockRequestData));

        expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
          expectAuditLogCreate({
            action: "MEMBER_REJECTED",
            entityType: "CommitteeMembership",
            entityId: "membership-test-id-001",
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            metadata: expect.objectContaining({ reason: "capacity" }),
          }),
        );
      });
    });

    // Validation tests
    test.each([
      { field: "membershipId", value: "" },
      { field: "acceptOrReject", value: "invalid" },
    ])(
      "should return 422 for invalid $field",
      async ({ field, value }: { field: string; value: unknown }) => {
        const mockRequestData = createMockHandleRequestData({ [field]: value });
        mockAuthSession(
          createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
        );

        const response = await POST(createMockRequest(mockRequestData));

        await expectErrorResponse(response, 422, "Invalid request data");
        expect(getMembershipMock(prismaMock).findUnique).not.toHaveBeenCalled();
      },
    );

    // Authentication tests
    describe("Authentication tests", () => {
      const authConfig: AuthTestConfig = {
        endpointName: "/api/committee/handleRequest",
        requiredPrivilege: PrivilegeLevel.Admin,
        mockRequest: () =>
          createMockRequest(
            createMockHandleRequestData({ acceptOrReject: "reject" }),
          ),
      };

      const setupMocks = () => {
        setupMembershipAuditSubjectMocks(prismaMock);
        stubMembershipRows(prismaMock, [
          createMockMembership({ status: "SUBMITTED" }),
        ]);
        getMembershipMock(prismaMock).updateMany.mockResolvedValue({ count: 1 });
      };

      const authTestSuite = createAuthTestSuite(
        authConfig,
        POST,
        mockAuthSession,
        setupMocks,
        200,
      );

      authTestSuite.forEach(({ description, runTest }) => {
        it(description, runTest);
      });
    });
  });
});
