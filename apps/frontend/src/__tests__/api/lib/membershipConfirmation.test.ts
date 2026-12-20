/**
 * Tests for SUBMITTED → ACTIVE / REJECTED membership confirmation service.
 */

import {
  PrivilegeLevel,
  type AuditLog,
  type CommitteeMembership,
  type Prisma,
} from "@prisma/client";
import {
  confirmSubmittedMembership,
  membershipDecisionError,
  membershipDecisionFailureFromError,
  PairedExitReportChanged,
  rejectSubmittedMembership,
} from "~/app/api/lib/membershipConfirmation";
import { MEMBER_CHANGED_MESSAGE } from "~/app/api/lib/exitReportAccess";
import { prismaMock, rawQueryMock } from "../../utils/mocks";
import {
  createMockMembership,
  echoMembershipWrites,
  DEFAULT_ACTIVE_TERM_ID,
  expectAuditLogCreate,
  expectMembershipUpdate,
  expectMembershipExitWrite,
  getAuditLogMock,
  jsonContaining,
  jsonLacking,
  resolvesTo,
  setupMembershipAuditSubjectMocks,
  stubActiveMemberCount,
  stubMembershipRows,
} from "../../utils/testUtils";
import { CLEARED_LETTER_FIELDS } from "~/lib/resignationLetter";

const ACTOR = {
  userId: "test-user-id",
  userRole: PrivilegeLevel.Admin,
};

const MEMBERSHIP_ID = "membership-test-id-001";
const OUTGOING_ID = "membership-target-id-002";
const MAX_SEATS = 4;
const REPORTED_AT = new Date("2026-10-30T15:04:05.678Z");

const stubMemberships = (rows: CommitteeMembership[]) =>
  stubMembershipRows(prismaMock, rows);

const candidate = (overrides: Partial<CommitteeMembership> = {}) =>
  createMockMembership({ id: MEMBERSHIP_ID, status: "SUBMITTED", ...overrides });

/** An ACTIVE member whose Exit Report is paired with the candidate. */
const pairedOutgoing = (overrides: Partial<CommitteeMembership> = {}) =>
  createMockMembership({
    id: OUTGOING_ID,
    voterRecordId: "OLD_MEMBER_ID",
    status: "ACTIVE",
    seatNumber: 2,
    exitReportedAt: REPORTED_AT,
    exitReportedById: "leader-1",
    exitReportedKind: "REMOVAL",
    removalReason: "MOVED_OUT_OF_DISTRICT",
    removalNotes: "Moved to Ohio",
    replacementMembershipId: MEMBERSHIP_ID,
    ...overrides,
  });

/** `replacing`: the outgoing membership the caller's eligibility check saw. */
const confirm = (replacing: string | null = null) =>
  confirmSubmittedMembership(prismaMock, {
    membershipId: MEMBERSHIP_ID,
    replacing,
    meetingRecordId: "meeting-001",
    actor: ACTOR,
    maxSeats: MAX_SEATS,
    membershipType: "APPOINTED",
  });

describe("membershipConfirmation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setupMembershipAuditSubjectMocks(prismaMock);
    rawQueryMock("$queryRaw").mockResolvedValue([]);
    prismaMock.committeeMembership.findFirst.mockResolvedValue(null);
    prismaMock.committeeMembership.findMany.mockResolvedValue([]);
    echoMembershipWrites();
    prismaMock.committeeMembership.updateMany.mockResolvedValue({ count: 1 });
    getAuditLogMock(prismaMock).create.mockResolvedValue({});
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

  describe("confirmSubmittedMembership", () => {
    it("returns accepted and logs MEMBER_CONFIRMED + MEMBER_ACTIVATED", async () => {
      stubMemberships([candidate()]);
      prismaMock.committeeMembership.count.mockResolvedValue(2);

      const result = await confirmSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        replacing: null,
        meetingRecordId: "meeting-001",
        actor: ACTOR,
        maxSeats: MAX_SEATS,
        membershipType: "APPOINTED",
      });

      expect(result).toEqual({ kind: "accepted" });
      expect(prismaMock.$queryRaw).toHaveBeenCalled();
      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipUpdate(
          {
            status: "ACTIVE",
            membershipType: "APPOINTED",
            meetingRecordId: "meeting-001",
          },
          { id: MEMBERSHIP_ID },
        ),
      );
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({ action: "MEMBER_CONFIRMED" }),
      );
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({ action: "MEMBER_ACTIVATED" }),
      );
    });

    it("uses caller-resolved membershipType in update and audit snapshots", async () => {
      stubMemberships([candidate({ membershipType: "PETITIONED" })]);
      prismaMock.committeeMembership.count.mockResolvedValue(0);

      await confirmSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        replacing: null,
        meetingRecordId: "meeting-001",
        actor: ACTOR,
        maxSeats: MAX_SEATS,
        membershipType: "PETITIONED",
      });

      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipUpdate(
          { status: "ACTIVE", membershipType: "PETITIONED" },
          { id: MEMBERSHIP_ID },
        ),
      );
      // Confirming a PETITIONED member flags their seat petitioned, and the
      // MEMBER_ACTIVATED row records it (MEMBER_CONFIRMED doesn't seat anyone).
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
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          action: "MEMBER_CONFIRMED",
          metadata: jsonLacking("seatPetitioned"),
        }),
      );
    });

    it("does not flag a second seat for a resubmitted petition winner whose old seat is taken", async () => {
      // Resubmission nulls seatNumber and activatedAt; only the audit log remembers seat 1.
      stubMemberships([
        createMockMembership({
          id: MEMBERSHIP_ID,
          status: "SUBMITTED",
          membershipType: null,
          seatNumber: null,
          activatedAt: null,
        }),
      ]);
      prismaMock.committeeMembership.count.mockResolvedValue(1);
      prismaMock.committeeMembership.findMany.mockResolvedValue([
        createMockMembership({ seatNumber: 1 }),
      ]);
      prismaMock.auditLog.findMany.mockImplementation(() =>
        resolvesTo<Array<Pick<AuditLog, "afterValue">>>([
          { afterValue: { status: "ACTIVE", seatNumber: 1 } },
        ]),
      );

      await confirmSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        replacing: null,
        meetingRecordId: "meeting-001",
        actor: ACTOR,
        maxSeats: MAX_SEATS,
        membershipType: "PETITIONED",
      });

      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipUpdate(
          { status: "ACTIVE", membershipType: "PETITIONED", seatNumber: 2 },
          { id: MEMBERSHIP_ID },
        ),
      );
      expect(prismaMock.seat.updateMany).not.toHaveBeenCalled();
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          action: "MEMBER_ACTIVATED",
          afterValue: jsonContaining({ seatNumber: 2 }),
          metadata: jsonLacking("seatPetitioned", "reusedPreviousSeat"),
        }),
      );
    });

    it("returns notFound when membership is missing", async () => {
      prismaMock.committeeMembership.findUnique.mockResolvedValue(null);

      const result = await confirmSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        replacing: null,
        meetingRecordId: "meeting-001",
        actor: ACTOR,
        maxSeats: MAX_SEATS,
        membershipType: "APPOINTED",
      });

      expect(result).toEqual({ kind: "notFound" });
    });

    it("returns notSubmitted when status is not SUBMITTED", async () => {
      prismaMock.committeeMembership.findUnique.mockResolvedValue(
        createMockMembership({ id: MEMBERSHIP_ID, status: "ACTIVE" }),
      );

      const result = await confirmSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        replacing: null,
        meetingRecordId: "meeting-001",
        actor: ACTOR,
        maxSeats: MAX_SEATS,
        membershipType: "APPOINTED",
      });

      expect(result).toEqual({ kind: "notSubmitted" });
    });

    it.each([
      ["accepted", "ACTIVE"],
      ["rejected", "REJECTED"],
    ] as const)(
      "returns notSubmitted and writes nothing when the candidate was %s while this waited for the lock",
      async (_case, status) => {
        // A full committee and no pairing left: what a second accept sees once
        // the first has seated the candidate.
        stubActiveMemberCount(prismaMock, 4);
        prismaMock.committeeMembership.findUnique.mockImplementation((args) =>
          resolvesTo<CommitteeMembership | null>(
            args.where.id !== MEMBERSHIP_ID
              ? null
              : rawQueryMock("$queryRaw").mock.calls.length === 0
                ? candidate()
                : candidate({ status }),
          ),
        );

        expect(await confirm()).toEqual({ kind: "notSubmitted" });
        expect(prismaMock.committeeMembership.update).not.toHaveBeenCalled();
        expect(prismaMock.committeeMembership.updateMany).not.toHaveBeenCalled();
        expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
      },
    );

    it("locks the candidate's row after the committee's, before re-reading it", async () => {
      stubMemberships([candidate()]);
      stubActiveMemberCount(prismaMock, 2);

      await confirm();

      const locks = rawQueryMock("$queryRaw")
        .mock.calls.map((call: unknown[]) => (call[0] as TemplateStringsArray).join("?"))
        .filter((sql) => sql.includes("FOR UPDATE"));
      expect(locks[0]).toContain('"CommitteeList"');
      expect(locks[1]).toContain('"CommitteeMembership"');
      // The candidate is read once before the locks and again after both.
      const [, rowLockOrder] = rawQueryMock("$queryRaw").mock.invocationCallOrder;
      const rereadOrder =
        prismaMock.committeeMembership.findUnique.mock.invocationCallOrder[1];
      expect(rereadOrder).toBeGreaterThan(rowLockOrder!);
    });

    it("returns anotherCommittee when voter is ACTIVE elsewhere", async () => {
      stubMemberships([candidate()]);
      prismaMock.committeeMembership.findFirst.mockResolvedValue(
        createMockMembership({ id: "other-membership" }),
      );

      const result = await confirmSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        replacing: null,
        meetingRecordId: "meeting-001",
        actor: ACTOR,
        maxSeats: MAX_SEATS,
        membershipType: "APPOINTED",
      });

      expect(result).toEqual({ kind: "anotherCommittee" });
    });

    it("treats a leftover submissionMetadata.removeMemberId as a plain add", async () => {
      stubMemberships([
        candidate({ submissionMetadata: { removeMemberId: "OLD_MEMBER_ID" } }),
        createMockMembership({
          id: OUTGOING_ID,
          voterRecordId: "OLD_MEMBER_ID",
          status: "ACTIVE",
        }),
      ]);
      prismaMock.committeeMembership.count.mockResolvedValue(2);

      expect(await confirm()).toEqual({ kind: "accepted" });
      expect(prismaMock.committeeMembership.update).not.toHaveBeenCalledWith(
        expectMembershipExitWrite(OUTGOING_ID, {}),
      );
    });

    it("returns atCapacity and auto-rejects with MEMBER_REJECTED audit", async () => {
      stubMemberships([candidate()]);
      prismaMock.committeeMembership.count.mockResolvedValue(4);

      const result = await confirmSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        replacing: null,
        meetingRecordId: "meeting-001",
        actor: ACTOR,
        maxSeats: MAX_SEATS,
        membershipType: "APPOINTED",
      });

      expect(result).toEqual({ kind: "atCapacity" });
      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipUpdate(
          {
            status: "REJECTED",
            rejectionNote: "Committee already full",
          },
          { id: MEMBERSHIP_ID },
        ),
      );
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({ action: "MEMBER_REJECTED" }),
      );
    });

    it("accepts replacement at capacity when replacement frees a seat (1.R.14)", async () => {
      stubMemberships([candidate(), pairedOutgoing()]);
      stubActiveMemberCount(prismaMock, 4, OUTGOING_ID);

      expect(await confirm(OUTGOING_ID)).toEqual({ kind: "accepted" });
      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipExitWrite(OUTGOING_ID, { status: "REMOVED" }),
      );
    });

    it("records the paired report's removal as reported, on exactly that report", async () => {
      stubMemberships([candidate(), pairedOutgoing()]);
      prismaMock.committeeMembership.count.mockResolvedValue(2);

      expect(await confirm(OUTGOING_ID)).toEqual({ kind: "accepted" });
      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipExitWrite(
          OUTGOING_ID,
          {
            status: "REMOVED",
            removalReason: "MOVED_OUT_OF_DISTRICT",
            removalNotes: "Moved to Ohio",
            resignationDateReceived: null,
            resignationMethod: null,
            seatNumber: null,
            exitReportedAt: null,
            exitReportedKind: null,
            replacementMembershipId: null,
          },
          { exitReportedAt: REPORTED_AT },
        ),
      );
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          action: "MEMBER_REMOVED",
          entityId: OUTGOING_ID,
          afterValue: jsonContaining({
            status: "REMOVED",
            removalReason: "MOVED_OUT_OF_DISTRICT",
            removalNotes: "Moved to Ohio",
          }),
          metadata: jsonContaining({
            reason: "replacement",
            replacementMembershipId: MEMBERSHIP_ID,
            reportedById: "leader-1",
            reportedAt: REPORTED_AT.toISOString(),
          }),
        }),
      );
    });

    it("records a paired resignation as RESIGNED with the reported date and method", async () => {
      stubMemberships([
        candidate(),
        pairedOutgoing({
          exitReportedKind: "RESIGNATION",
          removalReason: null,
          removalNotes: null,
          resignationDateReceived: new Date("2026-10-28T00:00:00.000Z"),
          resignationMethod: "EMAIL",
        }),
      ]);
      prismaMock.committeeMembership.count.mockResolvedValue(2);

      expect(await confirm(OUTGOING_ID)).toEqual({ kind: "accepted" });
      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipExitWrite(OUTGOING_ID, {
          status: "RESIGNED",
          resignationDateReceived: new Date("2026-10-28T00:00:00.000Z"),
          resignationMethod: "EMAIL",
          removalReason: null,
        }),
      );
      // The reported letter becomes the recorded one, as on the Admin's confirm (ticket 08).
      const exitWrite = prismaMock.committeeMembership.update.mock.calls.find(
        ([args]) => args.where.id === OUTGOING_ID,
      )?.[0];
      expect(exitWrite?.data).not.toHaveProperty("resignationLetterKey");
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          action: "MEMBER_RESIGNED",
          entityId: OUTGOING_ID,
          afterValue: jsonContaining({
            status: "RESIGNED",
            resignationDateReceived: "2026-10-28",
          }),
          metadata: jsonContaining({
            reason: "replacement",
            replacementMembershipId: MEMBERSHIP_ID,
          }),
        }),
      );
    });

    it("refuses a paired report that lacks what its exit needs, writing nothing", async () => {
      stubMemberships([
        candidate(),
        pairedOutgoing({
          exitReportedKind: "RESIGNATION",
          removalReason: null,
          resignationDateReceived: null,
          resignationMethod: null,
        }),
      ]);
      prismaMock.committeeMembership.count.mockResolvedValue(2);

      const result = await confirm(OUTGOING_ID);
      expect(result).toMatchObject({ kind: "replacementExitIncomplete" });
      expect(prismaMock.committeeMembership.update).not.toHaveBeenCalled();
      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
    });

    it("throws PairedExitReportChanged when the paired report changed before the write", async () => {
      stubMemberships([candidate(), pairedOutgoing()]);
      prismaMock.committeeMembership.count.mockResolvedValue(2);
      prismaMock.committeeMembership.update.mockRejectedValueOnce(
        Object.assign(new Error("Record to update not found."), { code: "P2025" }),
      );

      // Thrown, so the caller's transaction rolls back the seats it made.
      await expect(confirm(OUTGOING_ID)).rejects.toBeInstanceOf(PairedExitReportChanged);
      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
    });

    it("keeps the paired report pending, unpaired, when capacity auto-rejects the candidate", async () => {
      stubMemberships([candidate(), pairedOutgoing()]);
      // Over-full (5/4): even without the outgoing member, no room.
      stubActiveMemberCount(prismaMock, 5, OUTGOING_ID);

      expect(await confirm(OUTGOING_ID)).toEqual({ kind: "atCapacity" });
      expect(prismaMock.committeeMembership.updateMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.committeeMembership.updateMany).toHaveBeenCalledWith({
        where: { replacementMembershipId: MEMBERSHIP_ID },
        data: { replacementMembershipId: null },
      });
      // Only the candidate is written; the outgoing member is untouched.
      expect(
        prismaMock.committeeMembership.update.mock.calls.map(
          ([args]: [Prisma.CommitteeMembershipUpdateArgs]) => args.where.id,
        ),
      ).toEqual([MEMBERSHIP_ID]);
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          action: "MEMBER_REJECTED",
          entityId: MEMBERSHIP_ID,
          metadata: jsonContaining({
            reason: "capacity",
            unpairedExitReportMembershipId: OUTGOING_ID,
          }),
        }),
      );
      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalledWith(
        expectAuditLogCreate({ action: "MEMBER_EXIT_REPORT_REJECTED" }),
      );
    });

    it.each([
      ["lost its pairing", OUTGOING_ID, false],
      ["gained a pairing", null, true],
    ])(
      "writes nothing when the candidate %s after the eligibility check",
      async (_case, replacing, pairedNow) => {
        // Full, so going on as a plain add would reject the candidate for good.
        stubMemberships(pairedNow ? [candidate(), pairedOutgoing()] : [candidate()]);
        stubActiveMemberCount(prismaMock, 4, OUTGOING_ID);

        await expect(confirm(replacing)).rejects.toBeInstanceOf(PairedExitReportChanged);
        expect(prismaMock.committeeMembership.update).not.toHaveBeenCalled();
        expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
      },
    );

    it("unpairs nothing when capacity auto-rejects a plain add", async () => {
      stubMemberships([candidate()]);
      prismaMock.committeeMembership.count.mockResolvedValue(4);

      expect(await confirm()).toEqual({ kind: "atCapacity" });
      expect(prismaMock.committeeMembership.updateMany).not.toHaveBeenCalled();
    });

    it("throws when audit write fails (OrThrow contract)", async () => {
      stubMemberships([candidate()]);
      prismaMock.committeeMembership.count.mockResolvedValue(2);
      getAuditLogMock(prismaMock).create.mockRejectedValue(
        new Error("Audit write failed"),
      );

      await expect(
        confirmSubmittedMembership(prismaMock, {
          membershipId: MEMBERSHIP_ID,
          replacing: null,
          meetingRecordId: "meeting-001",
          actor: ACTOR,
          maxSeats: MAX_SEATS,
          membershipType: "APPOINTED",
        }),
      ).rejects.toThrow("Audit write failed");
    });
  });

  describe("rejectSubmittedMembership", () => {
    it("returns rejected and logs MEMBER_REJECTED with richer before snapshot", async () => {
      stubMemberships([candidate({ rejectionNote: null, meetingRecordId: null })]);

      const result = await rejectSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        actor: ACTOR,
        meetingRecordId: "meeting-001",
        rejectionNote: "Not eligible",
      });

      expect(result).toEqual({ kind: "rejected" });
      expect(prismaMock.committeeMembership.update).toHaveBeenCalledWith(
        expectMembershipUpdate(
          {
            status: "REJECTED",
            rejectionNote: "Not eligible",
            meetingRecordId: "meeting-001",
          },
          { id: MEMBERSHIP_ID, status: "SUBMITTED" },
        ),
      );
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({ action: "MEMBER_REJECTED" }),
      );
    });

    it("rejects the paired Exit Report too, leaving the outgoing member ACTIVE", async () => {
      stubMemberships([candidate(), pairedOutgoing()]);

      const result = await rejectSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        actor: ACTOR,
        meetingRecordId: "meeting-001",
        auditMetadata: { meetingRecordId: "meeting-001" },
      });

      expect(result).toEqual({ kind: "rejected" });
      expect(prismaMock.committeeMembership.updateMany).toHaveBeenCalledWith({
        where: { id: OUTGOING_ID, status: "ACTIVE", exitReportedAt: REPORTED_AT },
        data: {
          exitReportedAt: null,
          exitReportedById: null,
          exitReportedKind: null,
          replacementMembershipId: null,
          resignationDateReceived: null,
          resignationMethod: null,
          removalReason: null,
          removalNotes: null,
          ...CLEARED_LETTER_FIELDS,
        },
      });
      expect(getAuditLogMock(prismaMock).create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          action: "MEMBER_EXIT_REPORT_REJECTED",
          entityId: OUTGOING_ID,
          afterValue: jsonContaining({ status: "ACTIVE" }),
          metadata: jsonContaining({
            reason: "replacement_rejected",
            replacementMembershipId: MEMBERSHIP_ID,
            reportedById: "leader-1",
            reportedAt: REPORTED_AT.toISOString(),
            meetingRecordId: "meeting-001",
          }),
        }),
      );
    });

    it("throws when the paired report changed, and does not audit the rejection", async () => {
      stubMemberships([candidate(), pairedOutgoing()]);
      prismaMock.committeeMembership.updateMany.mockImplementation((args) =>
        resolvesTo<Prisma.BatchPayload>({
          count: args.where?.id === OUTGOING_ID ? 0 : 1,
        }),
      );

      await expect(
        rejectSubmittedMembership(prismaMock, {
          membershipId: MEMBERSHIP_ID,
          actor: ACTOR,
        }),
      ).rejects.toBeInstanceOf(PairedExitReportChanged);

      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalledWith(
        expectAuditLogCreate({ action: "MEMBER_REJECTED" }),
      );
      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalledWith(
        expectAuditLogCreate({ action: "MEMBER_EXIT_REPORT_REJECTED" }),
      );
    });

    it("writes no exit-report rejection for a plain add", async () => {
      stubMemberships([candidate()]);

      await rejectSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        actor: ACTOR,
      });

      expect(prismaMock.committeeMembership.updateMany).not.toHaveBeenCalled();
      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalledWith(
        expectAuditLogCreate({ action: "MEMBER_EXIT_REPORT_REJECTED" }),
      );
    });

    it("returns notSubmitted when the row is no longer SUBMITTED", async () => {
      stubMemberships([candidate()]);
      prismaMock.committeeMembership.update.mockRejectedValueOnce(
        Object.assign(new Error("Record to update not found."), { code: "P2025" }),
      );

      const result = await rejectSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        actor: ACTOR,
      });

      expect(result).toEqual({ kind: "notSubmitted" });
      expect(getAuditLogMock(prismaMock).create).not.toHaveBeenCalled();
    });

    it("returns notFound when membership is missing", async () => {
      prismaMock.committeeMembership.findUnique.mockResolvedValue(null);

      const result = await rejectSubmittedMembership(prismaMock, {
        membershipId: MEMBERSHIP_ID,
        actor: ACTOR,
      });

      expect(result).toEqual({ kind: "notFound" });
    });
  });

  describe("membershipDecisionError", () => {
    it("maps a changed paired report, returned or thrown, to 409 refresh", () => {
      expect(
        membershipDecisionError({ kind: "pairedExitReportChanged" }),
      ).toEqual({
        status: 409,
        message: MEMBER_CHANGED_MESSAGE,
        body: { error: MEMBER_CHANGED_MESSAGE },
      });
      expect(
        membershipDecisionFailureFromError(new PairedExitReportChanged()),
      ).toEqual({ kind: "pairedExitReportChanged" });
    });

    it("keeps the INELIGIBLE body for single decisions and a sentence for batches", () => {
      expect(membershipDecisionError({ kind: "atCapacity" })).toEqual({
        status: 422,
        message: "Committee is at capacity",
        body: { error: "INELIGIBLE", reasons: ["CAPACITY"] },
      });
      expect(membershipDecisionError({ kind: "anotherCommittee" })).toMatchObject({
        status: 422,
        body: { error: "INELIGIBLE", reasons: ["ALREADY_IN_ANOTHER_COMMITTEE"] },
      });
    });

    it("leaves an unexpected error to the caller", () => {
      expect(membershipDecisionFailureFromError(new Error("boom"))).toBeNull();
    });
  });
});
