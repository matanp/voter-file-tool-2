/**
 * SRS 2.6 — API tests for POST /api/admin/petition-outcomes/record.
 */

import { POST } from "~/app/api/admin/petition-outcomes/record/route";
import { PrivilegeLevel, type Prisma, type Seat } from "@prisma/client";
import {
  createMockMembership,
  createMockSession,
  createMockRequest,
  expectSuccessResponse,
  expectErrorResponse,
  expectAuditLogCreate,
  expectMembershipCreate,
  expectMembershipUpdate,
  expectMembershipExitWrite,
  jsonContaining,
  createMockVoterRecord,
  DEFAULT_ACTIVE_TERM_ID,
  getMembershipMock,
  getAuditLogMock,
  firstCallArg,
} from "../../../utils/testUtils";
import { mockAuthSession, mockHasPrivilege, prismaMock } from "../../../utils/mocks";
import { CLEARED_LETTER_FIELDS } from "~/lib/resignationLetter";

const SEAT_ID = "seat-1";

function createValidPayload(overrides: Record<string, unknown> = {}) {
  return {
    committeeListId: 1,
    seatNumber: 1,
    primaryDate: "2024-09-15",
    candidates: [
      { voterRecordId: "V1", voteCount: 10, outcome: "WON_PRIMARY" as const },
      { voterRecordId: "V2", voteCount: 5, outcome: "LOST_PRIMARY" as const },
    ],
    ...overrides,
  };
}

function setupSeatAndNoHolder() {
  (prismaMock.seat as { findUnique: jest.Mock }).findUnique.mockResolvedValue({
    id: SEAT_ID,
    committeeListId: 1,
    termId: DEFAULT_ACTIVE_TERM_ID,
    seatNumber: 1,
    isPetitioned: false,
    petitionOutcomeRecordedAt: null,
  });
  getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
}

function setupNoExistingMemberships() {
  getMembershipMock(prismaMock).findUnique.mockResolvedValue(null);
}

function setupTransactionMocks() {
  (prismaMock.seat as { updateMany: jest.Mock }).updateMany.mockResolvedValue({
    count: 1,
  });
  getMembershipMock(prismaMock).create.mockResolvedValue({
    id: "mem-1",
    voterRecordId: "V1",
    committeeListId: 1,
    termId: DEFAULT_ACTIVE_TERM_ID,
    status: "ACTIVE",
  });
  getMembershipMock(prismaMock).update.mockResolvedValue({});
  getAuditLogMock(prismaMock).create.mockResolvedValue({});
}

function setupCommitteeAndCandidateVoters() {
  (prismaMock as { committeeList: { findUnique: jest.Mock } }).committeeList.findUnique.mockResolvedValue({
    id: 1,
    cityTown: "Test City",
    legDistrict: 1,
    electionDistrict: 1,
    term: { id: DEFAULT_ACTIVE_TERM_ID, label: "2024–2026" },
  });
  (prismaMock as { voterRecord: { findMany: jest.Mock } }).voterRecord.findMany.mockImplementation(
    ({ where }: { where: { VRCNUM: { in: string[] } } }) =>
      Promise.resolve(where.VRCNUM.in.map((VRCNUM) => createMockVoterRecord({ VRCNUM }))),
  );
}

describe("POST /api/admin/petition-outcomes/record", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthSession(createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }));
    mockHasPrivilege(true);
    setupSeatAndNoHolder();
    setupNoExistingMemberships();
    setupTransactionMocks();
    setupCommitteeAndCandidateVoters();
  });

  it("returns 422 when no winner and not all tie", async () => {
    const body = createValidPayload({
      candidates: [
        { voterRecordId: "V1", outcome: "LOST_PRIMARY" },
        { voterRecordId: "V2", outcome: "LOST_PRIMARY" },
      ],
    });
    const response = await POST(createMockRequest(body));
    await expectErrorResponse(response, 422, "Invalid request data");
    expect(prismaMock.seat?.findUnique).not.toHaveBeenCalled();
  });

  it("returns 422 when two winners", async () => {
    const body = createValidPayload({
      candidates: [
        { voterRecordId: "V1", outcome: "WON_PRIMARY" },
        { voterRecordId: "V2", outcome: "WON_PRIMARY" },
      ],
    });
    const response = await POST(createMockRequest(body));
    await expectErrorResponse(response, 422, "Invalid request data");
  });

  it("returns 422 when duplicate candidate voterRecordIds", async () => {
    const body = createValidPayload({
      candidates: [
        { voterRecordId: "V1", outcome: "WON_PRIMARY" },
        { voterRecordId: "V1", outcome: "LOST_PRIMARY" },
      ],
    });
    const response = await POST(createMockRequest(body));
    await expectErrorResponse(response, 422, "Invalid request data");
  });

  it("returns 422 when candidates array is empty", async () => {
    const body = createValidPayload({ candidates: [] });
    const response = await POST(createMockRequest(body));
    await expectErrorResponse(response, 422, "Invalid request data");
  });

  it("returns 404 when seat does not exist", async () => {
    (prismaMock.seat as { findUnique: jest.Mock }).findUnique.mockResolvedValue(null);
    const response = await POST(createMockRequest(createValidPayload()));
    await expectErrorResponse(response, 404, "Seat not found for this committee and term");
  });

  it("returns 409 when seat has already had an outcome recorded", async () => {
    (prismaMock.seat as { findUnique: jest.Mock }).findUnique.mockResolvedValue({
      id: SEAT_ID,
      committeeListId: 1,
      termId: DEFAULT_ACTIVE_TERM_ID,
      seatNumber: 1,
      isPetitioned: true,
      petitionOutcomeRecordedAt: new Date("2026-06-23T12:00:00.000Z"),
    });
    const response = await POST(createMockRequest(createValidPayload()));
    await expectErrorResponse(response, 409, "Outcome already recorded for this seat; it cannot be resubmitted");
    expect(getMembershipMock(prismaMock).findFirst).not.toHaveBeenCalled();
    expect(getMembershipMock(prismaMock).create).not.toHaveBeenCalled();
    expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
  });

  it("returns 409 when a concurrent request records the seat before transaction writes", async () => {
    (prismaMock.seat as { updateMany: jest.Mock }).updateMany.mockResolvedValue({
      count: 0,
    });

    const response = await POST(createMockRequest(createValidPayload()));

    await expectErrorResponse(response, 409, "Outcome already recorded for this seat; it cannot be resubmitted");
    expect((prismaMock.seat as { updateMany: jest.Mock }).updateMany).toHaveBeenCalledWith({
      where: { id: SEAT_ID, petitionOutcomeRecordedAt: null },
      data: { petitionOutcomeRecordedAt: expect.any(Date) as Date, isPetitioned: true },
    });
    expect(getMembershipMock(prismaMock).create).not.toHaveBeenCalled();
    expect(getMembershipMock(prismaMock).update).not.toHaveBeenCalled();
    expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
  });

  it("records an outcome on a seat already flagged petitioned without a recorded outcome", async () => {
    // An imported petitioned seat (or one flagged by the backfill) is petitioned but has
    // no recorded outcome, so the recorder must still accept it.
    prismaMock.seat.findUnique.mockResolvedValue({
      id: SEAT_ID,
      committeeListId: 1,
      termId: DEFAULT_ACTIVE_TERM_ID,
      seatNumber: 1,
      isPetitioned: true,
      petitionOutcomeRecordedAt: null,
      weight: null,
    } satisfies Seat);

    const response = await POST(createMockRequest(createValidPayload()));

    await expectSuccessResponse(
      response,
      { message: "Petition outcome recorded", seatNumber: 1 },
      200,
    );
    const claim = firstCallArg<Prisma.SeatUpdateManyArgs>(
      prismaMock.seat.updateMany,
    );
    expect(claim.where).toEqual({
      id: SEAT_ID,
      petitionOutcomeRecordedAt: null,
    });
    expect(claim.data).toMatchObject({ isPetitioned: true });
    expect(claim.data.petitionOutcomeRecordedAt).toBeInstanceOf(Date);
  });

  it("returns 409 when seat is occupied by another member", async () => {
    getMembershipMock(prismaMock).findFirst.mockResolvedValue({
      voterRecordId: "OTHER",
    });
    const response = await POST(createMockRequest(createValidPayload()));
    await expectErrorResponse(
      response,
      409,
      "Seat is already occupied by another member; resolve before recording petition outcome",
    );
  });

  it("records outcome and sets winner ACTIVE with seat, losers PETITIONED_LOST", async () => {
    const body = createValidPayload();
    const response = await POST(createMockRequest(body));

    await expectSuccessResponse(response, { message: "Petition outcome recorded", seatNumber: 1 }, 200);

    expect(prismaMock.seat?.findUnique).toHaveBeenCalledWith({
      where: {
        committeeListId_termId_seatNumber: {
          committeeListId: 1,
          termId: DEFAULT_ACTIVE_TERM_ID,
          seatNumber: 1,
        },
      },
    });

    const seatUpdate = (prismaMock.seat as { updateMany: jest.Mock }).updateMany;
    expect(seatUpdate).toHaveBeenCalledWith({
      where: { id: SEAT_ID, petitionOutcomeRecordedAt: null },
      data: { petitionOutcomeRecordedAt: expect.any(Date) as Date, isPetitioned: true },
    });

    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
      expectAuditLogCreate({ action: "PETITION_RECORDED" }),
    );
    expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
      expectAuditLogCreate({ action: "MEMBER_ACTIVATED" }),
    );

    const allAuditCalls = getAuditLogMock(prismaMock).create.mock.calls;
    const petitionRecordedCalls = allAuditCalls.filter((call: unknown[]) => {
      const arg = call[0] as { data: { action: string } };
      return arg.data.action === "PETITION_RECORDED";
    });
    expect(petitionRecordedCalls).toHaveLength(3);

    const candidatePetitionMetadata = petitionRecordedCalls
      .map((call: unknown[]) => {
        const arg = call[0] as {
          data: { metadata?: { candidateVoterRecordId?: string } };
        };
        return arg.data.metadata;
      })
      .filter(
        (
          metadata,
        ): metadata is {
          candidateVoterRecordId: string;
          seatNumber: number;
          outcome: "WON" | "LOST";
          voteCount: number | null;
          resultingStatus: "ACTIVE" | "PETITIONED_LOST";
          activated: boolean;
          exclusionReason: "lost_primary" | null;
        } => Boolean(metadata && typeof metadata === "object" && "candidateVoterRecordId" in metadata),
      );

    expect(candidatePetitionMetadata).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          candidateVoterRecordId: "V1",
          seatNumber: 1,
          primaryDate: "2024-09-15T00:00:00.000Z",
          outcome: "WON",
          voteCount: 10,
          resultingStatus: "ACTIVE",
          activated: true,
          exclusionReason: null,
        }),
        expect.objectContaining({
          candidateVoterRecordId: "V2",
          seatNumber: 1,
          primaryDate: "2024-09-15T00:00:00.000Z",
          outcome: "LOST",
          voteCount: 5,
          resultingStatus: "PETITIONED_LOST",
          activated: false,
          exclusionReason: "lost_primary",
        }),
      ]),
    );

    const summaryMetadata = petitionRecordedCalls
      .map((call: unknown[]) => {
        const arg = call[0] as {
          data: { metadata?: { candidateOutcomes?: unknown[] } };
        };
        return arg.data.metadata;
      })
      .find((metadata) => metadata && "candidateOutcomes" in metadata);
    expect(summaryMetadata).toEqual(
      expect.objectContaining({
        candidateCount: 2,
      }),
    );
  });

  it("records unopposed winner as ACTIVE", async () => {
    const body = createValidPayload({
      candidates: [{ voterRecordId: "V1", voteCount: 1, outcome: "UNOPPOSED" }],
    });
    const response = await POST(createMockRequest(body));

    await expectSuccessResponse(response, { message: "Petition outcome recorded", seatNumber: 1 }, 200);

    expect(getMembershipMock(prismaMock).create).toHaveBeenCalledWith(
      expectMembershipCreate({
        status: "ACTIVE",
        seatNumber: 1,
        membershipType: "PETITIONED",
        petitionSeatNumber: 1,
      }),
    );

    const petitionCandidateMetadata = prismaMock.auditLog
      .create.mock.calls.map((call: unknown[]) => {
        const arg = call[0] as {
          data: {
            action: string;
            metadata?: { candidateVoterRecordId?: string };
          };
        };
        if (arg.data.action !== "PETITION_RECORDED") return null;
        if (!arg.data.metadata || !("candidateVoterRecordId" in arg.data.metadata)) {
          return null;
        }
        return arg.data.metadata;
      })
      .find((metadata) => metadata?.candidateVoterRecordId === "V1");

    expect(petitionCandidateMetadata).toEqual(
      expect.objectContaining({
        candidateVoterRecordId: "V1",
        outcome: "UNOPPOSED",
        resultingStatus: "ACTIVE",
        activated: true,
      }),
    );
  });

  describe("Seat.isPetitioned follows whether someone won the seat", () => {
    const seatAudit = () =>
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          action: "PETITION_RECORDED",
          entityType: "Seat",
          entityId: SEAT_ID,
        }),
      );
    const seatAuditValues = () => {
      seatAudit();
      const row = prismaMock.auditLog.create.mock.calls
        .map(([args]) => args.data)
        .find((data) => data.entityType === "Seat");
      return { before: row?.beforeValue, after: row?.afterValue };
    };
    const tiePayload = createValidPayload({
      candidates: [
        { voterRecordId: "V1", voteCount: 5, outcome: "TIE" },
        { voterRecordId: "V2", voteCount: 5, outcome: "TIE" },
      ],
    });

    it("a win flags the seat and the audit records it", async () => {
      const response = await POST(createMockRequest(createValidPayload()));

      expect(response.status).toBe(200);
      const claim = firstCallArg<Prisma.SeatUpdateManyArgs>(
        prismaMock.seat.updateMany,
      );
      expect(claim.data).toMatchObject({ isPetitioned: true });
      const { before, after } = seatAuditValues();
      expect(before).toMatchObject({ isPetitioned: false });
      expect(after).toMatchObject({ isPetitioned: true });
    });

    it("a tie latches the seat without flagging it", async () => {
      const response = await POST(createMockRequest(tiePayload));

      expect(response.status).toBe(200);
      const claim = firstCallArg<Prisma.SeatUpdateManyArgs>(
        prismaMock.seat.updateMany,
      );
      expect(claim.data).not.toHaveProperty("isPetitioned");
      expect(claim.data.petitionOutcomeRecordedAt).toBeInstanceOf(Date);
      const { before, after } = seatAuditValues();
      expect(before).toMatchObject({ isPetitioned: false });
      expect(after).toMatchObject({ isPetitioned: false });
    });

    it("a tie leaves an already-petitioned seat petitioned", async () => {
      prismaMock.seat.findUnique.mockResolvedValue({
        id: SEAT_ID,
        committeeListId: 1,
        termId: DEFAULT_ACTIVE_TERM_ID,
        seatNumber: 1,
        isPetitioned: true,
        petitionOutcomeRecordedAt: null,
        weight: null,
      } satisfies Seat);

      const response = await POST(createMockRequest(tiePayload));

      expect(response.status).toBe(200);
      const claim = firstCallArg<Prisma.SeatUpdateManyArgs>(
        prismaMock.seat.updateMany,
      );
      expect(claim.data).not.toHaveProperty("isPetitioned");
      const { before, after } = seatAuditValues();
      expect(before).toMatchObject({ isPetitioned: true });
      expect(after).toMatchObject({ isPetitioned: true });
    });

    it("all candidates losing is rejected before the seat is touched", async () => {
      const response = await POST(
        createMockRequest(
          createValidPayload({
            candidates: [
              { voterRecordId: "V1", outcome: "LOST_PRIMARY" },
              { voterRecordId: "V2", outcome: "LOST_PRIMARY" },
            ],
          }),
        ),
      );

      expect(response.status).toBe(422);
      expect(prismaMock.seat.updateMany).not.toHaveBeenCalled();
    });
  });

  it("records tie as PETITIONED_TIE with null seatNumber", async () => {
    const body = createValidPayload({
      candidates: [
        { voterRecordId: "V1", voteCount: 5, outcome: "TIE" },
        { voterRecordId: "V2", voteCount: 5, outcome: "TIE" },
      ],
    });
    const response = await POST(createMockRequest(body));

    await expectSuccessResponse(response, { message: "Petition outcome recorded", seatNumber: 1 }, 200);

    const createCalls = getMembershipMock(prismaMock).create.mock.calls;
    expect(createCalls.length).toBe(2);
    createCalls.forEach((call: unknown[]) => {
      const arg = (call as [{ data: { status: string; seatNumber: number | null } }])[0];
      expect(arg.data.status).toBe("PETITIONED_TIE");
      expect(arg.data.seatNumber).toBeNull();
      expect(arg.data.status).not.toBe("PETITIONED_WON");
    });

    const tieMetadataRows = prismaMock.auditLog
      .create.mock.calls.map((call: unknown[]) => {
        const arg = call[0] as {
          data: {
            action: string;
            metadata?: {
              outcome?: string;
              resultingStatus?: string;
              exclusionReason?: string | null;
              activated?: boolean;
              candidateVoterRecordId?: string;
            };
          };
        };
        if (arg.data.action !== "PETITION_RECORDED") return null;
        if (!arg.data.metadata?.candidateVoterRecordId) return null;
        return arg.data.metadata;
      })
      .filter(
        (
          metadata,
        ): metadata is {
          outcome: string;
          resultingStatus: string;
          exclusionReason: string | null;
          activated: boolean;
          candidateVoterRecordId: string;
        } => metadata != null,
      );

    expect(tieMetadataRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          outcome: "TIE",
          resultingStatus: "PETITIONED_TIE",
          exclusionReason: "tie_primary",
          activated: false,
        }),
      ]),
    );
  });

  it("updates existing membership when candidate already has membership", async () => {
    prismaMock.committeeMembership
      .findUnique.mockResolvedValueOnce(
        createMockMembership({
          id: "existing-1",
          voterRecordId: "V1",
          status: "SUBMITTED",
        }),
      )
      .mockResolvedValueOnce(
        createMockMembership({
          id: "existing-2",
          voterRecordId: "V2",
          status: "SUBMITTED",
        }),
      );

    const body = createValidPayload();
    const response = await POST(createMockRequest(body));

    await expectSuccessResponse(response, { message: "Petition outcome recorded", seatNumber: 1 }, 200);

    expect(getMembershipMock(prismaMock).update).toHaveBeenCalled();
    expect(getMembershipMock(prismaMock).update).toHaveBeenCalledWith(
      expectMembershipUpdate(
        {
          status: "ACTIVE",
          seatNumber: 1,
          membershipType: "PETITIONED",
          petitionSeatNumber: 1,
        },
        { id: "existing-1" },
      ),
    );
  });

  it("clears a RESIGNED winner's Resignation Letter columns (ticket 08 decision 15)", async () => {
    prismaMock.committeeMembership.findUnique
      .mockResolvedValueOnce(
        createMockMembership({
          id: "existing-1",
          voterRecordId: "V1",
          status: "RESIGNED",
          resignationLetterKey: "resignation-letters/existing-1/a.pdf",
          resignationLetterContentType: "application/pdf",
          resignationLetterFileName: "a.pdf",
        }),
      )
      .mockResolvedValueOnce(null);

    const response = await POST(createMockRequest(createValidPayload()));

    await expectSuccessResponse(response, { message: "Petition outcome recorded", seatNumber: 1 }, 200);
    expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
      expectMembershipUpdate(
        { status: "ACTIVE", ...CLEARED_LETTER_FIELDS },
        { id: "existing-1" },
      ),
    );
  });

  it.each([
    {
      label: "loses",
      candidates: [
        { voterRecordId: "V1", voteCount: 10, outcome: "WON_PRIMARY" as const },
        { voterRecordId: "V2", voteCount: 5, outcome: "LOST_PRIMARY" as const },
      ],
      status: "PETITIONED_LOST" as const,
    },
    {
      label: "ties",
      candidates: [
        { voterRecordId: "V1", voteCount: 7, outcome: "TIE" as const },
        { voterRecordId: "V2", voteCount: 7, outcome: "TIE" as const },
      ],
      status: "PETITIONED_TIE" as const,
    },
  ])(
    "unpairs a replacement candidate who $label, leaving the outgoing report pending",
    async ({ candidates, status }) => {
      prismaMock.committeeMembership.findUnique
        .mockResolvedValueOnce(null) // V1 is new
        .mockResolvedValueOnce(
          createMockMembership({
            id: "candidate",
            voterRecordId: "V2",
            status: "SUBMITTED",
          }),
        )
        .mockResolvedValueOnce(
          createMockMembership({
            id: "outgoing",
            status: "ACTIVE",
            replacementMembershipId: "candidate",
          }),
        ); // the report paired with the candidate
      prismaMock.committeeMembership.updateMany.mockResolvedValue({ count: 1 });

      const response = await POST(
        createMockRequest(createValidPayload({ candidates })),
      );

      expect(response.status).toBe(200);
      expect(prismaMock.committeeMembership.updateMany).toHaveBeenCalledWith({
        where: { replacementMembershipId: "candidate" },
        data: { replacementMembershipId: null },
      });
      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipUpdate({ status, seatNumber: null }, { id: "candidate" }),
      );
    },
  );

  it("clears an incumbent loser's pending Exit Report and records it in the audit", async () => {
    const reportedAt = new Date("2026-10-30T15:04:05.678Z");
    const incumbent = createMockMembership({
      id: "incumbent",
      voterRecordId: "V2",
      status: "ACTIVE",
      seatNumber: 2,
      exitReportedAt: reportedAt,
      exitReportedById: "leader-1",
      exitReportedKind: "RESIGNATION",
    });
    prismaMock.committeeMembership
      .findUnique.mockResolvedValueOnce(null) // V1, the winner, is new
      .mockResolvedValueOnce(incumbent)
      .mockResolvedValueOnce(incumbent); // locked reread before leaving ACTIVE

    const response = await POST(createMockRequest(createValidPayload()));

    expect(response.status).toBe(200);
    expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
      expectMembershipExitWrite("incumbent", {
        status: "PETITIONED_LOST",
        seatNumber: null,
        exitReportedAt: null,
        exitReportedById: null,
        exitReportedKind: null,
      }),
    );
    expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
      expectAuditLogCreate({
        action: "PETITION_RECORDED",
        entityId: "incumbent",
        metadata: jsonContaining({
          resultingStatus: "PETITIONED_LOST",
          supersededExitReport: {
            reportedById: "leader-1",
            reportedAt: reportedAt.toISOString(),
            kind: "RESIGNATION",
          },
        }),
      }),
    );
  });

  it("returns 500 when audit write fails and rolls back the transaction", async () => {
    prismaMock.auditLog.create.mockRejectedValue(new Error("Audit write failed"));

    const response = await POST(createMockRequest(createValidPayload()));

    await expectErrorResponse(response, 500, "Internal server error");
    expect(prismaMock.$transaction).toHaveBeenCalled();
  });
});
