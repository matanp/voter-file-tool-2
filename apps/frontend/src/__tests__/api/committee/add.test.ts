import { POST } from "~/app/api/committee/add/route";
import { copyObject, deleteObject } from "~/lib/s3Utils";
import { PrivilegeLevel, Prisma, type MembershipStatus } from "@prisma/client";
import {
  createMockSession,
  createMockCommitteeData,
  createMockCommittee,
  createMockRequest,
  expectSuccessResponse,
  expectErrorResponse,
  createMockGovernanceConfig,
  createMockMembership,
  echoMembershipWrites,
  DEFAULT_ACTIVE_TERM_ID,
  createMockVoterRecord,
  expectMembershipCreate,
  expectMembershipUpdate,
  expectAuditLogCreate,
  jsonContaining,
  jsonLacking,
  getMembershipMock,
  getAuditLogMock,
  getMeetingRecordMock,
  setupEligibilityPass,
  validationTestCases,
  createAuthTestSuite,
  parseJsonResponse,
  type AuthTestConfig,
} from "../../utils/testUtils";
import { validationErrorResponseSchema } from "@voter-file-tool/shared-validators";
import {
  MEMBER_EMAIL_MESSAGE,
  MEMBER_PHONE_MESSAGE,
} from "~/lib/validations/committee";
import {
  mockAuthSession,
  prismaMock,
} from "../../utils/mocks";

/** Typed refs to avoid unsafe-call/assignment (mock imports can be inferred as error in some configs). */
const setupEligibilityPassTyped = setupEligibilityPass as (mock: unknown) => void;
const getMembershipMockTyped = getMembershipMock as (mock: unknown) => ReturnType<typeof getMembershipMock>;

describe("/api/committee/add", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("POST /api/committee/add", () => {
    /** Set up mocks for the full happy-path (new membership created). */
    const setupHappyPath = () => {
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig(),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
      prismaMock.voterRecord.findUnique.mockResolvedValue(
        createMockVoterRecord(),
      );
      setupEligibilityPassTyped(prismaMock);
      getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(null);
      echoMembershipWrites();
    };

    it("should successfully add a member to a committee", async () => {
      const mockCommitteeData = createMockCommitteeData();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      setupHappyPath();

      const response = await POST(createMockRequest(mockCommitteeData));

      await expectSuccessResponse(
        response,
        { success: true, message: "Member added to committee" },
        200,
      );
      const lted = {
        cityTown: mockCommitteeData.cityTown,
        legDistrict: Number(mockCommitteeData.legDistrict),
        electionDistrict: Number(mockCommitteeData.electionDistrict),
        termId: DEFAULT_ACTIVE_TERM_ID,
      };
      // Created inside the transaction, so a refused add rolls it back.
      expect(prismaMock.committeeList.createMany).toHaveBeenCalledWith({
        data: [lted],
        skipDuplicates: true,
      });
      expect(prismaMock.committeeList.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { cityTown_legDistrict_electionDistrict_termId: lted },
        include: { term: { select: { id: true, label: true } } },
      });
      expect(getMembershipMockTyped(prismaMock).create).toHaveBeenCalledWith(
        expectMembershipCreate({
          membershipType: "APPOINTED",
          seatNumber: 1,
        }),
      );
      // An appointee's seat isn't flagged; no other write here touches Seat.
      expect(prismaMock.seat.updateMany).not.toHaveBeenCalled();
    });

    it("should store PETITIONED when membershipType is provided", async () => {
      const mockCommitteeData = createMockCommitteeData({
        membershipType: "PETITIONED",
      });
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      setupHappyPath();

      const response = await POST(createMockRequest(mockCommitteeData));

      await expectSuccessResponse(
        response,
        { success: true, message: "Member added to committee" },
        200,
      );
      expect(getMembershipMockTyped(prismaMock).create).toHaveBeenCalledWith(
        expectMembershipCreate({
          membershipType: "PETITIONED",
          seatNumber: 1,
        }),
      );
      // A petitioned member's seat is flagged petitioned for the term, and the
      // activation's audit row records it.
      expect(prismaMock.seat.updateMany).toHaveBeenCalledWith({
        where: {
          committeeListId: 1,
          termId: DEFAULT_ACTIVE_TERM_ID,
          seatNumber: 1,
          isPetitioned: false,
        },
        data: { isPetitioned: true },
      });
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          action: "MEMBER_ACTIVATED",
          metadata: jsonContaining({ seatPetitioned: true }),
        }),
      );
    });

    it("should store email and phone in submissionMetadata when provided (SRS 2.1a)", async () => {
      const mockCommitteeData = createMockCommitteeData({
        email: "contact@example.com",
        phone: "555-1234",
      });
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      setupHappyPath();

      const response = await POST(createMockRequest(mockCommitteeData));

      await expectSuccessResponse(
        response,
        { success: true, message: "Member added to committee" },
        200,
      );
      expect(getMembershipMockTyped(prismaMock).create).toHaveBeenCalledWith(
        expectMembershipCreate({
          membershipType: "APPOINTED",
          seatNumber: 1,
          submissionMetadata: {
            email: "contact@example.com",
            phone: "555-1234",
          },
        }),
      );
    });

    it("should return warnings and persist eligibilityWarnings in submissionMetadata when eligibility has warnings (SRS §2.2)", async () => {
      const mockCommitteeData = createMockCommitteeData();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      setupHappyPath();
      (prismaMock.voterRecord.findFirst as jest.Mock).mockResolvedValue({
        latestRecordEntryYear: 2024,
        latestRecordEntryNumber: 2,
      });

      const response = await POST(createMockRequest(mockCommitteeData));

      type AddSuccessWithWarnings = {
        success: boolean;
        message: string;
        warnings?: Array<{ code: string; message: string }>;
      };
      const data = await parseJsonResponse<AddSuccessWithWarnings>(response);
      expect(response.status).toBe(200);
      expect(data.success).toBe(true);
      expect(Array.isArray(data.warnings)).toBe(true);
      expect(data.warnings?.length).toBeGreaterThan(0);
      const firstWarning = data.warnings?.[0];
      expect(firstWarning?.code).toBe("POSSIBLY_INACTIVE");
      expect(firstWarning?.message).toContain("most recent voter file import");

      expect(getMembershipMockTyped(prismaMock).create).toHaveBeenCalledTimes(1);
      type CreateArg = { data: { submissionMetadata?: { eligibilityWarnings?: Array<{ code: string; message: string }> } } };
      const createCalls = getMembershipMockTyped(prismaMock).create.mock.calls as Array<[CreateArg]>;
      const createCallArg = createCalls[0]?.[0]?.data;
      expect(createCallArg?.submissionMetadata?.eligibilityWarnings).toBeDefined();
      const storedWarnings =
        createCallArg?.submissionMetadata?.eligibilityWarnings ?? [];
      expect(storedWarnings.length).toBeGreaterThan(0);
      expect(storedWarnings[0]?.code).toBe("POSSIBLY_INACTIVE");
      expect(storedWarnings[0]?.message).toContain("most recent voter file import");
    });

    it("should re-activate an existing non-active membership instead of creating", async () => {
      const mockCommitteeData = createMockCommitteeData();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig(),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
      setupEligibilityPassTyped(prismaMock);
      // Existing REJECTED membership → should be re-activated via update
      getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(
        createMockMembership({ status: "REJECTED" }),
      );
      getMembershipMockTyped(prismaMock).update.mockResolvedValue(
        createMockMembership({ status: "ACTIVE" }),
      );

      const response = await POST(createMockRequest(mockCommitteeData));

      await expectSuccessResponse(
        response,
        { success: true, message: "Member added to committee" },
        200,
      );
      expect(getMembershipMockTyped(prismaMock).update).toHaveBeenCalledWith(
        expectMembershipUpdate({
          status: "ACTIVE",
          membershipType: "APPOINTED",
          seatNumber: 1,
        }),
      );
      expect(getMembershipMockTyped(prismaMock).create).not.toHaveBeenCalled();
    });

    it("should clear a RESIGNED member's letter columns on re-add and leave the object in R2 (ticket 08)", async () => {
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig(),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
      setupEligibilityPassTyped(prismaMock);
      const letterKey = "resignation-letters/membership-test-id-001/a.pdf";
      getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(
        createMockMembership({
          status: "RESIGNED",
          resignationLetterKey: letterKey,
          resignationLetterContentType: "application/pdf",
          resignationLetterFileName: "a.pdf",
        }),
      );
      getMembershipMockTyped(prismaMock).update.mockResolvedValue(
        createMockMembership({ status: "ACTIVE" }),
      );

      const response = await POST(createMockRequest(createMockCommitteeData()));

      expect(response.status).toBe(200);
      expect(getMembershipMockTyped(prismaMock).update).toHaveBeenCalledWith(
        expectMembershipUpdate({
          status: "ACTIVE",
          resignationLetterKey: null,
          resignationLetterContentType: null,
          resignationLetterFileName: null,
        }),
      );
      expect(jest.mocked(copyObject)).not.toHaveBeenCalled();
      expect(jest.mocked(deleteObject)).not.toHaveBeenCalled();
    });

    describe("what an earlier cycle left on the row", () => {
      const oldMetadata = {
        requestNotes: "Old note",
        email: "old@example.com",
        phone: "555-0100",
        eligibilityWarnings: [{ code: "RECENT_RESIGNATION", message: "Old" }],
      };

      /** Direct-adds a member who already has a row; returns what the update wrote. */
      const readd = async (
        row: Parameters<typeof createMockMembership>[0],
        body: Parameters<typeof createMockCommitteeData>[0] = {},
      ) => {
        mockAuthSession(
          createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
        );
        setupHappyPath();
        prismaMock.committeeMembership.findUnique.mockResolvedValue(
          createMockMembership(row),
        );
        const response = await POST(
          createMockRequest(createMockCommitteeData(body)),
        );
        expect(response.status).toBe(200);
        expect(prismaMock.committeeMembership.update).toHaveBeenCalledTimes(1);
        return prismaMock.committeeMembership.update.mock.calls[0]![0].data;
      };

      it.each<MembershipStatus>([
        "RESIGNED",
        "REMOVED",
        "REJECTED",
        "PETITIONED_LOST",
        "PETITIONED_TIE",
      ])("clears a %s member's old contact details, notes and warnings", async (status) => {
        const data = await readd({ status, submissionMetadata: oldMetadata });

        // toBe: Jest treats Prisma's null markers as equal to each other.
        expect(data.submissionMetadata).toBe(Prisma.DbNull);
      });

      it("saves only the new contact details for a former member", async () => {
        const data = await readd(
          { status: "RESIGNED", submissionMetadata: oldMetadata },
          { phone: "555-0199" },
        );

        expect(data.submissionMetadata).toEqual({ phone: "555-0199" });
      });

      it("keeps a pending submission's note, email and phone, but not its old warnings", async () => {
        const data = await readd({
          status: "SUBMITTED",
          submissionMetadata: oldMetadata,
        });

        expect(data.submissionMetadata).toEqual({
          requestNotes: "Old note",
          email: "old@example.com",
          phone: "555-0100",
        });
      });

      it("prefers contact details typed in the add over a pending submission's", async () => {
        const data = await readd(
          { status: "SUBMITTED", submissionMetadata: oldMetadata },
          { email: "new@example.com" },
        );

        expect(data.submissionMetadata).toEqual({
          requestNotes: "Old note",
          email: "new@example.com",
          phone: "555-0100",
        });
      });

      it("clears a pending submission that has only old warnings", async () => {
        const data = await readd({
          status: "SUBMITTED",
          submissionMetadata: {
            eligibilityWarnings: oldMetadata.eligibilityWarnings,
          },
        });

        expect(data.submissionMetadata).toBe(Prisma.DbNull);
      });

      it("clears the old exit, rejection, petition and meeting fields", async () => {
        const old = new Date("2025-05-01T00:00:00.000Z");
        const data = await readd({
          status: "REMOVED",
          activatedAt: old,
          confirmedAt: old,
          resignedAt: old,
          removedAt: old,
          rejectedAt: old,
          rejectionNote: "Old rejection",
          resignationDateReceived: old,
          resignationMethod: "EMAIL",
          removalReason: "OTHER",
          removalNotes: "Old removal",
          petitionVoteCount: 12,
          petitionPrimaryDate: old,
          meetingRecordId: "old-meeting",
        });

        expect(data).toMatchObject({
          confirmedAt: null,
          resignedAt: null,
          removedAt: null,
          rejectedAt: null,
          rejectionNote: null,
          resignationDateReceived: null,
          resignationMethod: null,
          removalReason: null,
          removalNotes: null,
          petitionVoteCount: null,
          petitionPrimaryDate: null,
          meetingRecordId: null,
        });
        const { activatedAt } = data;
        if (!(activatedAt instanceof Date)) throw new Error("activatedAt not set");
        expect(activatedAt.getTime()).toBeGreaterThan(old.getTime());
      });
    });

    it("unpairs a pending replacement candidate it adds directly, after activating it", async () => {
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig(),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
      setupEligibilityPassTyped(prismaMock);
      const candidate = createMockMembership({ status: "SUBMITTED" });
      prismaMock.committeeMembership.findUnique.mockResolvedValue(candidate);
      prismaMock.committeeMembership.update.mockResolvedValue(
        createMockMembership({ status: "ACTIVE" }),
      );

      const response = await POST(createMockRequest(createMockCommitteeData()));

      expect(response.status).toBe(200);
      // The outgoing member's report stays pending, as an ordinary report.
      expect(prismaMock.committeeMembership.updateMany).toHaveBeenCalledWith({
        where: { replacementMembershipId: candidate.id },
        data: { replacementMembershipId: null },
      });
      // After: the activation locks the row, so a concurrent resubmit can't
      // pair it between the unpair and the activation.
      expect(
        prismaMock.committeeMembership.update.mock.invocationCallOrder[0],
      ).toBeLessThan(
        prismaMock.committeeMembership.updateMany.mock.invocationCallOrder[0]!,
      );
    });

    it("should return 200 idempotent when member is already ACTIVE in this committee", async () => {
      const mockCommitteeData = createMockCommitteeData();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig(),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
      setupEligibilityPassTyped(prismaMock);
      getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(
        createMockMembership({ status: "ACTIVE" }),
      );

      const response = await POST(createMockRequest(mockCommitteeData));

      await expectSuccessResponse(
        response,
        {
          success: true,
          message: "Member already active in this committee",
          idempotent: true,
        },
        200,
      );
      expect(getMembershipMockTyped(prismaMock).create).not.toHaveBeenCalled();
      expect(getMembershipMockTyped(prismaMock).update).not.toHaveBeenCalled();
    });

    it("should return 422 INELIGIBLE when member is already ACTIVE in another committee", async () => {
      const mockCommitteeData = createMockCommitteeData();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig(),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
      setupEligibilityPassTyped(prismaMock);
      getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(null);
      // Second findFirst call (inside tx): voter is ACTIVE in committee id 999
      getMembershipMockTyped(prismaMock).findFirst
        .mockResolvedValueOnce(null) // validateEligibility
        .mockResolvedValue(
          createMockMembership({ committeeListId: 999, status: "ACTIVE" }),
        );

      const response = await POST(createMockRequest(mockCommitteeData));

      await expectErrorResponse(
        response,
        422,
        "INELIGIBLE",
      );
      const body = (await response.json()) as { reasons?: string[] };
      expect(body.reasons).toContain("ALREADY_IN_ANOTHER_COMMITTEE");
      expect(getMembershipMockTyped(prismaMock).create).not.toHaveBeenCalled();
    });

    it("should return 422 INELIGIBLE when committee is at capacity", async () => {
      const mockCommitteeData = createMockCommitteeData();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
      setupEligibilityPassTyped(prismaMock);
      getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(null);
      getMembershipMockTyped(prismaMock).findFirst.mockResolvedValue(null);
      getMembershipMockTyped(prismaMock).count.mockResolvedValue(4); // at capacity

      const response = await POST(createMockRequest(mockCommitteeData));

      await expectErrorResponse(response, 422, "INELIGIBLE");
      const body = (await response.json()) as { reasons?: string[] };
      expect(body.reasons).toContain("CAPACITY");
      expect(getMembershipMockTyped(prismaMock).create).not.toHaveBeenCalled();
    });

    it("enforces capacity under concurrent add requests", async () => {
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );

      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 2 }),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
      setupEligibilityPassTyped(prismaMock);
      prismaMock.$queryRaw.mockResolvedValue([] as never);

      const activeSeatByVoter = new Map<string, number>();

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

      getMembershipMockTyped(prismaMock).findUnique.mockImplementation(
        async (args: {
          where: {
            voterRecordId_committeeListId_termId: { voterRecordId: string };
          };
        }) => {
          const voterId =
            args.where.voterRecordId_committeeListId_termId.voterRecordId;
          const seatNumber = activeSeatByVoter.get(voterId);
          if (!seatNumber) return null;
          return createMockMembership({
            voterRecordId: voterId,
            status: "ACTIVE",
            seatNumber,
          });
        },
      );

      getMembershipMockTyped(prismaMock).findFirst.mockResolvedValue(null);
      getMembershipMockTyped(prismaMock).count.mockImplementation(
        async () => activeSeatByVoter.size,
      );
      getMembershipMockTyped(prismaMock).findMany.mockImplementation(
        async () =>
          Array.from(activeSeatByVoter.values()).map((seatNumber) => ({
            seatNumber,
          })),
      );
      getMembershipMockTyped(prismaMock).create.mockImplementation(
        async (args: {
          data: {
            voterRecordId: string;
            committeeListId: number;
            termId: string;
            status: MembershipStatus;
            seatNumber: number | null;
          };
        }) => {
          if (args.data.seatNumber != null) {
            activeSeatByVoter.set(args.data.voterRecordId, args.data.seatNumber);
          }

          return createMockMembership({
            voterRecordId: args.data.voterRecordId,
            committeeListId: args.data.committeeListId,
            termId: args.data.termId,
            status: args.data.status,
            seatNumber: args.data.seatNumber,
          });
        },
      );

      const memberIds = ["CONC-1", "CONC-2", "CONC-3", "CONC-4"];
      const responses = await Promise.all(
        memberIds.map((memberId) =>
          POST(createMockRequest(createMockCommitteeData({ memberId }))),
        ),
      );

      const outcomes = await Promise.all(
        responses.map(async (response) => ({
          status: response.status,
          body: (await response.json()) as Record<string, unknown>,
        })),
      );

      const acceptedCount = outcomes.filter(
        (outcome) =>
          outcome.status === 200 &&
          outcome.body.message === "Member added to committee",
      ).length;
      const capacityRejectedCount = outcomes.filter(
        (outcome) =>
          outcome.status === 422 &&
          outcome.body.error === "INELIGIBLE" &&
          Array.isArray(outcome.body.reasons) &&
          outcome.body.reasons.includes("CAPACITY"),
      ).length;

      expect(acceptedCount).toBe(2);
      expect(capacityRejectedCount).toBe(2);
      expect(activeSeatByVoter.size).toBe(2);
    });

    it("should return 422 INELIGIBLE when voter not in DB (NOT_REGISTERED)", async () => {
      const mockCommitteeData = createMockCommitteeData();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig(),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
      prismaMock.voterRecord.findUnique.mockResolvedValue(null); // voter not found

      const response = await POST(createMockRequest(mockCommitteeData));

      await expectErrorResponse(response, 422, "INELIGIBLE");
      const body = (await response.json()) as { reasons?: string[] };
      expect(body.reasons).toContain("NOT_REGISTERED");
      expect(getMembershipMockTyped(prismaMock).create).not.toHaveBeenCalled();
    });

    it("should return 409, not success, for a P2002 other than active-per-term", async () => {
      const mockCommitteeData = createMockCommitteeData();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig(),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
      setupEligibilityPassTyped(prismaMock);
      getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(null);
      getMembershipMockTyped(prismaMock).create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unique constraint", {
          code: "P2002",
          clientVersion: "5.0.0",
          meta: {
            target: ["voterRecordId", "committeeListId", "termId"],
          },
        }),
      );

      const response = await POST(createMockRequest(mockCommitteeData));

      // Only the ACTIVE check in the transaction may say the member is already added.
      expect(response.status).toBe(409);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body).toEqual({
        error:
          "The committee changed while this member was being added. Reload and try again.",
      });
    });

    it("should return 422 INELIGIBLE for P2002 active-per-term conflict", async () => {
      const mockCommitteeData = createMockCommitteeData();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig(),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
      setupEligibilityPassTyped(prismaMock);
      getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(null);
      getMembershipMockTyped(prismaMock).create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unique constraint", {
          code: "P2002",
          clientVersion: "5.0.0",
          meta: { target: ["voterRecordId", "termId"] },
        }),
      );

      const response = await POST(createMockRequest(mockCommitteeData));

      await expectErrorResponse(response, 422, "INELIGIBLE");
      const body = (await response.json()) as { reasons?: string[] };
      expect(body.reasons).toContain("ALREADY_IN_ANOTHER_COMMITTEE");
    });

    it("should return 500 for generic database error", async () => {
      const mockCommitteeData = createMockCommitteeData();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig(),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockRejectedValue(
        new Error("Database error"),
      );

      const response = await POST(createMockRequest(mockCommitteeData));

      await expectErrorResponse(response, 500, "Internal server error");
    });

    it("should return 500 for non-P2025 PrismaClientKnownRequestError", async () => {
      const mockCommitteeData = createMockCommitteeData();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig(),
      );
      prismaMock.committeeList.findUniqueOrThrow.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Some DB error", {
          code: "P2000",
          clientVersion: "5.0.0",
        }),
      );

      const response = await POST(createMockRequest(mockCommitteeData));

      await expectErrorResponse(response, 500, "Internal server error");
    });

    describe("meetingRecordId", () => {
      const asAdmin = () => {
        mockAuthSession(
          createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
        );
      };

      it("should save the meeting on the membership and in the audit metadata", async () => {
        asAdmin();
        setupHappyPath();
        getMeetingRecordMock(prismaMock).findUnique.mockResolvedValue({
          id: "meeting-1",
        });

        const response = await POST(
          createMockRequest(
            createMockCommitteeData({ meetingRecordId: "meeting-1" }),
          ),
        );

        expect(response.status).toBe(200);
        expect(getMeetingRecordMock(prismaMock).findUnique).toHaveBeenCalledWith({
          where: { id: "meeting-1" },
          select: { id: true },
        });
        expect(getMembershipMockTyped(prismaMock).create).toHaveBeenCalledWith(
          expectMembershipCreate({
            membershipType: "APPOINTED",
            meetingRecordId: "meeting-1",
          }),
        );
        expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
          expectAuditLogCreate({
            action: "MEMBER_ACTIVATED",
            metadata: jsonContaining({ meetingRecordId: "meeting-1" }),
          }),
        );
      });

      it("should add without a meeting and not look one up", async () => {
        asAdmin();
        setupHappyPath();

        const response = await POST(createMockRequest(createMockCommitteeData()));

        expect(response.status).toBe(200);
        expect(getMeetingRecordMock(prismaMock).findUnique).not.toHaveBeenCalled();
        expect(getMembershipMockTyped(prismaMock).create).toHaveBeenCalledWith({
          data: jsonLacking("meetingRecordId"),
        });
        expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
          expectAuditLogCreate({
            action: "MEMBER_ACTIVATED",
            metadata: jsonLacking("meetingRecordId"),
          }),
        );
      });

      it("should clear an earlier cycle's meeting when re-activating without one", async () => {
        asAdmin();
        setupHappyPath();
        getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(
          createMockMembership({
            status: "REJECTED",
            meetingRecordId: "old-meeting",
          }),
        );

        const response = await POST(createMockRequest(createMockCommitteeData()));

        expect(response.status).toBe(200);
        expect(getMembershipMockTyped(prismaMock).update).toHaveBeenCalledWith(
          expectMembershipUpdate({ status: "ACTIVE", meetingRecordId: null }),
        );
      });

      it("should save the meeting when re-activating with one", async () => {
        asAdmin();
        setupHappyPath();
        getMeetingRecordMock(prismaMock).findUnique.mockResolvedValue({
          id: "meeting-1",
        });
        getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(
          createMockMembership({
            status: "REJECTED",
            meetingRecordId: "old-meeting",
          }),
        );

        const response = await POST(
          createMockRequest(
            createMockCommitteeData({ meetingRecordId: "meeting-1" }),
          ),
        );

        expect(response.status).toBe(200);
        expect(getMembershipMockTyped(prismaMock).update).toHaveBeenCalledWith(
          expectMembershipUpdate({
            status: "ACTIVE",
            meetingRecordId: "meeting-1",
          }),
        );
      });

      it("should return 422 for an unknown meeting and write nothing", async () => {
        asAdmin();
        setupHappyPath();
        getMeetingRecordMock(prismaMock).findUnique.mockResolvedValue(null);

        const response = await POST(
          createMockRequest(
            createMockCommitteeData({ meetingRecordId: "no-such-meeting" }),
          ),
        );

        expect(response.status).toBe(422);
        await expect(response.json()).resolves.toMatchObject({
          error: "This meeting record no longer exists.",
          fieldErrors: { meetingRecordId: [expect.any(String)] },
        });
        expect(prismaMock.committeeList.createMany).not.toHaveBeenCalled();
        expect(getMembershipMockTyped(prismaMock).create).not.toHaveBeenCalled();
        expect(getMembershipMockTyped(prismaMock).update).not.toHaveBeenCalled();
        expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
      });

      it("should return 422 for a meeting on a PETITIONED add and write nothing", async () => {
        asAdmin();
        setupHappyPath();
        getMeetingRecordMock(prismaMock).findUnique.mockResolvedValue({
          id: "meeting-1",
        });

        const response = await POST(
          createMockRequest(
            createMockCommitteeData({
              membershipType: "PETITIONED",
              meetingRecordId: "meeting-1",
            }),
          ),
        );

        expect(response.status).toBe(422);
        await expect(response.json()).resolves.toMatchObject({
          error: "Petitioned members aren't seated at a meeting.",
          fieldErrors: { meetingRecordId: [expect.any(String)] },
        });
        expect(prismaMock.committeeList.createMany).not.toHaveBeenCalled();
        expect(getMembershipMockTyped(prismaMock).create).not.toHaveBeenCalled();
        expect(getMembershipMockTyped(prismaMock).update).not.toHaveBeenCalled();
        expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
      });
    });

    // Audit log tests (SRS 1.5c)
    describe("Audit logging", () => {
      it("should log MEMBER_ACTIVATED audit event after successful add", async () => {
        const mockCommitteeData = createMockCommitteeData();
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.Admin },
        });

        mockAuthSession(mockSession);
        setupHappyPath();

        await POST(createMockRequest(mockCommitteeData));

        expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
          expectAuditLogCreate({
            action: "MEMBER_ACTIVATED",
            entityType: "CommitteeMembership",
            entityId: "membership-test-id-001",
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            afterValue: expect.objectContaining({ status: "ACTIVE" }),
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            metadata: expect.objectContaining({
              subject: expect.objectContaining({
                memberName: "John Doe",
                cityTown: "Test City",
                voterRecordId: "TEST123456",
              }),
            }),
          }),
        );
      });

      it("should NOT log audit event for idempotent no-op (already ACTIVE)", async () => {
        const mockCommitteeData = createMockCommitteeData();
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.Admin },
        });

        mockAuthSession(mockSession);
        prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
          createMockGovernanceConfig(),
        );
        prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(createMockCommittee());
        getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(
          createMockMembership({ status: "ACTIVE" }),
        );

        await POST(createMockRequest(mockCommitteeData));

        expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
      });

      it("should return 500 when audit log write fails", async () => {
        const mockCommitteeData = createMockCommitteeData();
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.Admin },
        });

        mockAuthSession(mockSession);
        setupHappyPath();
        getAuditLogMock(prismaMock).create.mockRejectedValue(
          new Error("Audit log write failed"),
        );

        const response = await POST(createMockRequest(mockCommitteeData));

        await expectErrorResponse(response, 500, "Internal server error");
        expect(prismaMock.$transaction).toHaveBeenCalled();
      });
    });

    test.each([
      { field: "phone", value: "abc", message: MEMBER_PHONE_MESSAGE },
      { field: "phone", value: "12", message: MEMBER_PHONE_MESSAGE },
      { field: "email", value: "not-an-email", message: MEMBER_EMAIL_MESSAGE },
    ])(
      "should return 422 with a field error for $field $value",
      async ({ field, value, message }) => {
        mockAuthSession(
          createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
        );

        const response = await POST(
          createMockRequest(createMockCommitteeData({ [field]: value }, false)),
        );

        expect(response.status).toBe(422);
        expect(
          validationErrorResponseSchema.parse(await parseJsonResponse(response)),
        ).toEqual({
          error: "Invalid request data",
          fieldErrors: { [field]: [message] },
        });
        expect(prismaMock.committeeList.createMany).not.toHaveBeenCalled();
      },
    );

    // Parameterized validation tests
    test.each([
      ...validationTestCases.missingFields,
      ...validationTestCases.invalidElectionDistrict,
    ])(
      "should return 422 for $field validation failure",
      async ({ field, value, expectedError }) => {
        const mockCommitteeData = createMockCommitteeData(
          { [field]: value },
          false,
        );
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.Admin },
        });

        mockAuthSession(mockSession);

        const response = await POST(createMockRequest(mockCommitteeData));

        await expectErrorResponse(response, 422, expectedError);
        expect(prismaMock.committeeList.createMany).not.toHaveBeenCalled();
      },
    );

    test.each(validationTestCases.invalidNumeric)(
      "should return 422 for invalid numeric $field",
      async ({ field, value, expectedError }) => {
        const mockCommitteeData = createMockCommitteeData(
          { [field]: value },
          false,
        );
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.Admin },
        });

        mockAuthSession(mockSession);

        const response = await POST(createMockRequest(mockCommitteeData));

        await expectErrorResponse(response, 422, expectedError);
        expect(prismaMock.committeeList.createMany).not.toHaveBeenCalled();
      },
    );

    // Authentication tests
    describe("Authentication tests", () => {
      const authConfig: AuthTestConfig = {
        endpointName: "/api/committee/add",
        requiredPrivilege: PrivilegeLevel.Admin,
        mockRequest: () => createMockRequest(createMockCommitteeData()),
      };

      const setupMocks = () => {
        prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
          createMockGovernanceConfig(),
        );
        prismaMock.committeeList.findUniqueOrThrow.mockResolvedValue(
          createMockCommittee(),
        );
        setupEligibilityPassTyped(prismaMock);
        getMembershipMockTyped(prismaMock).findUnique.mockResolvedValue(null);
        getMembershipMockTyped(prismaMock).create.mockResolvedValue(
          createMockMembership({ status: "ACTIVE" }),
        );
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
