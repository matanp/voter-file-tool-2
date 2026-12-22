/**
 * SUBMITTED → ACTIVE / REJECTED membership transitions for appointment paths.
 * Shared by handleRequest and meetings/decisions bulk confirm.
 *
 * A replacement is a Submission paired with an Exit Report on the member being
 * replaced: the outgoing ACTIVE row's `replacementMembershipId` points at the
 * candidate (ticket 09). Accepting the candidate records the outgoing member's
 * exit as reported, in the same transaction; an Admin rejecting it rejects
 * the paired report too, as the Admin's reject of a report would. A capacity
 * auto-reject only unpairs: the reported exit stays pending on its own.
 */

import {
  type CommitteeMembership,
  type MembershipType,
  type Prisma,
  type PrivilegeLevel,
} from "@prisma/client";
import {
  ACTIVE_MEMBERSHIP_STATUS,
  ALREADY_IN_ANOTHER_COMMITTEE_ERROR,
  type CommitteeMembershipClient,
  isActiveMembershipPerTermConflict,
  isCommitteeAtCapacity,
  isVoterActiveInAnotherCommittee,
} from "~/app/api/lib/committeeValidation";
import { MEMBER_CHANGED_MESSAGE } from "~/app/api/lib/exitReportAccess";
import {
  activateMembershipInSeat,
  ensureSeatsExist,
  seatActivationAuditMetadata,
} from "~/app/api/lib/seatUtils";
import {
  rejectExitReport,
  reportedExit,
  writeMembershipExit,
  writeMembershipLeavingSubmitted,
} from "~/app/api/lib/membershipExit";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import prisma from "~/lib/prisma";
import {
  fetchMembershipAuditSubject,
  mergeAuditMetadata,
} from "~/lib/auditMembershipSubject";
import type { EligibilityWarning } from "~/lib/eligibility";

/**
 * The outgoing member's paired Exit Report changed between its read and its
 * write (rejected, rewritten or confirmed meanwhile). Thrown, not returned, so
 * the caller's transaction rolls back what this decision already wrote: the
 * candidate's REJECTED status on a reject, the seats on an accept.
 */
export class PairedExitReportChanged extends Error {
  constructor() {
    super("Paired exit report changed");
    this.name = "PairedExitReportChanged";
  }
}

export type ConfirmMembershipActor = {
  userId: string;
  userRole: PrivilegeLevel;
};

export type ConfirmSubmittedMembershipParams = {
  membershipId: string;
  /**
   * The membership the caller's eligibility check took the candidate to
   * replace (`findReplacedMembershipId`), or null for a plain add. If the
   * pairing is different by the time the locks are held, the accept throws
   * `PairedExitReportChanged`.
   */
  replacing: string | null;
  meetingRecordId: string;
  actor: ConfirmMembershipActor;
  maxSeats: number;
  membershipType: MembershipType;
  eligibilityWarnings?: EligibilityWarning[];
  auditMetadata?: Record<string, unknown>;
};

export type ConfirmSubmittedMembershipResult =
  | { kind: "accepted" }
  | { kind: "notFound" }
  | { kind: "notSubmitted" }
  | { kind: "anotherCommittee" }
  | { kind: "replacementTargetInvalid" }
  /** The paired report lacks what its exit needs; reject it, or the candidate. */
  | { kind: "replacementExitIncomplete"; message: string }
  | { kind: "atCapacity" };

export type RejectSubmittedMembershipParams = {
  membershipId: string;
  actor: ConfirmMembershipActor;
  meetingRecordId?: string;
  rejectionNote?: string | null;
  auditMetadata?: Record<string, unknown>;
};

export type RejectSubmittedMembershipResult =
  | { kind: "rejected" }
  | { kind: "notSubmitted" }
  | { kind: "notFound" };

/**
 * Rejects the Exit Report that was paired with `candidateId` (`outgoing`, as
 * read before the candidate's rejection unpaired it): clears the report and
 * its exit fields (the Admin's reject rule), leaving the outgoing member
 * ACTIVE. Audited as `MEMBER_EXIT_REPORT_REJECTED` with
 * `reason: "replacement_rejected"`. Throws `PairedExitReportChanged` when the
 * report changed before the clear, so the caller's transaction rolls the
 * candidate rejection back.
 */
async function rejectPairedExitReport(
  tx: Prisma.TransactionClient,
  outgoing: CommitteeMembership,
  candidateId: string,
  actor: ConfirmMembershipActor,
  auditMetadata: Record<string, unknown> | undefined,
): Promise<void> {
  if (!outgoing.exitReportedAt) return;

  const cleared = await rejectExitReport(
    tx,
    { ...outgoing, exitReportedAt: outgoing.exitReportedAt },
    actor,
    {
      ...auditMetadata,
      reason: "replacement_rejected",
      replacementMembershipId: candidateId,
    },
    await fetchMembershipAuditSubject(tx, outgoing),
  );
  if (!cleared) throw new PairedExitReportChanged();
}

/**
 * The id of the membership a pending candidate would replace (the row whose
 * Exit Report is paired with them), or null for a plain add. For the
 * eligibility check before an accept; `confirmSubmittedMembership` reads the
 * pairing again under its locks.
 */
export async function findReplacedMembershipId(
  candidateId: string,
  client: CommitteeMembershipClient = prisma,
): Promise<string | null> {
  const outgoing = await client.committeeMembership.findUnique({
    where: { replacementMembershipId: candidateId },
    select: { id: true },
  });
  return outgoing?.id ?? null;
}

/** Confirms a SUBMITTED membership: lock and re-read, capacity, seat assign, ACTIVE update, audit pair. */
export async function confirmSubmittedMembership(
  tx: Prisma.TransactionClient,
  params: ConfirmSubmittedMembershipParams,
): Promise<ConfirmSubmittedMembershipResult> {
  const {
    membershipId,
    replacing,
    meetingRecordId,
    actor,
    maxSeats,
    membershipType,
    eligibilityWarnings = [],
    auditMetadata,
  } = params;
  const { userId, userRole } = actor;

  const unlocked = await tx.committeeMembership.findUnique({
    where: { id: membershipId },
  });

  if (!unlocked) {
    return { kind: "notFound" };
  }

  if (unlocked.status !== "SUBMITTED") {
    return { kind: "notSubmitted" };
  }

  // Lock committee row for atomic capacity+seat assignment (1.R.7).
  await tx.$queryRaw`
    SELECT id
    FROM "CommitteeList"
    WHERE id = ${unlocked.committeeListId}
    FOR UPDATE
  `;

  // Another decision may have landed while this waited. Without the re-read, a
  // second accept of a candidate who took the last seat finds a full committee,
  // and the capacity reject below overwrites the member the first one seated.
  // The row lock keeps a reject, which doesn't take the committee lock, out too.
  await tx.$queryRaw`
    SELECT "id"
    FROM "CommitteeMembership"
    WHERE "id" = ${membershipId}
    FOR UPDATE
  `;
  const submittedMembership = await tx.committeeMembership.findUnique({
    where: { id: membershipId },
  });
  if (submittedMembership?.status !== "SUBMITTED") {
    return { kind: "notSubmitted" };
  }

  // SRS §7.1: Reject if voter is already ACTIVE in another committee.
  if (
    await isVoterActiveInAnotherCommittee(
      submittedMembership.voterRecordId,
      submittedMembership.committeeListId,
      submittedMembership.termId,
      tx,
    )
  ) {
    return { kind: "anotherCommittee" };
  }

  // The CHECK constraint keeps a pairing only on an ACTIVE row with a pending
  // report, so a row found here is the outgoing member as reported.
  const replacementTarget = await tx.committeeMembership.findUnique({
    where: { replacementMembershipId: submittedMembership.id },
  });
  // The exit report was rejected, confirmed or re-paired since the eligibility
  // check. Going on as a plain add would hit the capacity reject below on a
  // full committee and end a candidate who should stay pending.
  if ((replacementTarget?.id ?? null) !== replacing) {
    throw new PairedExitReportChanged();
  }
  let replacementExit: ReturnType<typeof reportedExit> | null = null;
  if (replacementTarget) {
    if (
      replacementTarget.status !== ACTIVE_MEMBERSHIP_STATUS ||
      replacementTarget.exitReportedAt === null
    ) {
      return { kind: "replacementTargetInvalid" };
    }
    replacementExit = reportedExit(replacementTarget);
    if (replacementExit.kind === "incomplete") {
      return {
        kind: "replacementExitIncomplete",
        message: replacementExit.message,
      };
    }
  }

  if (
    await isCommitteeAtCapacity(
      submittedMembership.committeeListId,
      submittedMembership.termId,
      maxSeats,
      replacementTarget?.id ?? null,
      tx,
    )
  ) {
    const capacityRejectSubject = await fetchMembershipAuditSubject(tx, {
      voterRecordId: submittedMembership.voterRecordId,
      committeeListId: submittedMembership.committeeListId,
      termId: submittedMembership.termId,
    });
    // A full committee says nothing about whether the outgoing member left:
    // their report stays pending on its own, unpaired, for the Admin to
    // confirm or reject. The rejection's audit row names the report it let go.
    const { unpairedReport } = await writeMembershipLeavingSubmitted(
      tx,
      submittedMembership,
      {
        status: "REJECTED",
        rejectedAt: new Date(),
        rejectionNote: "Committee already full",
      },
    );
    await logAuditEventOrThrow(tx, {
      actor: { userId, userRole },
      action: "MEMBER_REJECTED",
      entity: { type: "CommitteeMembership", id: membershipId },
      before: { status: "SUBMITTED" },
      after: { status: "REJECTED", rejectionNote: "Committee already full" },
      metadata: mergeAuditMetadata(
        {
          reason: "capacity",
          ...(unpairedReport
            ? { unpairedExitReportMembershipId: unpairedReport.id }
            : {}),
        },
        capacityRejectSubject,
      ),
    });

    return { kind: "atCapacity" };
  }

  await ensureSeatsExist(
    submittedMembership.committeeListId,
    submittedMembership.termId,
    { tx, maxSeats },
  );

  if (replacementTarget?.exitReportedAt && replacementExit?.kind === "ok") {
    const reportedAt = replacementTarget.exitReportedAt;
    const { exit, afterValue } = replacementExit;
    // Exactly the report the pairing was read with: a report rejected or
    // rewritten since is refused, like the Admin's confirm.
    const exitResult = await writeMembershipExit(
      tx,
      replacementTarget,
      { ...exit, extra: { seatNumber: null } },
      { expectedExitReportedAt: reportedAt },
    );
    if (exitResult.kind !== "written") {
      throw new PairedExitReportChanged();
    }
    await logAuditEventOrThrow(tx, {
      actor: { userId, userRole },
      action: exit.status === "RESIGNED" ? "MEMBER_RESIGNED" : "MEMBER_REMOVED",
      entity: { type: "CommitteeMembership", id: replacementTarget.id },
      before: {
        status: ACTIVE_MEMBERSHIP_STATUS,
        ...(replacementTarget.seatNumber != null
          ? { seatNumber: replacementTarget.seatNumber }
          : {}),
      },
      after: afterValue,
      metadata: mergeAuditMetadata(
        {
          reason: "replacement",
          replacementMembershipId: submittedMembership.id,
          reportedById: replacementTarget.exitReportedById,
          reportedAt: reportedAt.toISOString(),
        },
        await fetchMembershipAuditSubject(tx, replacementTarget),
      ),
    });
  }

  const now = new Date();

  const existingMeta =
    submittedMembership.submissionMetadata &&
    typeof submittedMembership.submissionMetadata === "object" &&
    !Array.isArray(submittedMembership.submissionMetadata)
      ? (submittedMembership.submissionMetadata as Record<string, unknown>)
      : {};
  const updatedSubmissionMetadata =
    eligibilityWarnings.length > 0
      ? { ...existingMeta, eligibilityWarnings }
      : existingMeta;

  // A resubmitted former member may be returning; the helper decides their seat.
  const activation = await activateMembershipInSeat(tx, {
    committeeListId: submittedMembership.committeeListId,
    termId: submittedMembership.termId,
    maxSeats,
    membershipType,
    existing: submittedMembership,
    data: {
      confirmedAt: now,
      activatedAt: now,
      meetingRecordId,
      submissionMetadata:
        Object.keys(updatedSubmissionMetadata).length > 0
          ? (updatedSubmissionMetadata as Prisma.InputJsonValue)
          : undefined,
    },
  });
  const { seatNumber } = activation;

  const confirmedSnapshot = {
    status: "CONFIRMED" as const,
    membershipType,
    seatNumber,
    confirmedAt: now.toISOString(),
    activatedAt: now.toISOString(),
    meetingRecordId,
  };
  const activatedSnapshot = {
    status: ACTIVE_MEMBERSHIP_STATUS,
    membershipType,
    seatNumber,
    confirmedAt: now.toISOString(),
    activatedAt: now.toISOString(),
    meetingRecordId,
  };

  const acceptedSubject = await fetchMembershipAuditSubject(tx, {
    ...submittedMembership,
    seatNumber,
  });
  const auditMetadataWithSubject = mergeAuditMetadata(
    auditMetadata,
    acceptedSubject,
  );

  await logAuditEventOrThrow(tx, {
    actor: { userId, userRole },
    action: "MEMBER_CONFIRMED",
    entity: { type: "CommitteeMembership", id: membershipId },
    before: { status: "SUBMITTED" },
    after: confirmedSnapshot,
    metadata: auditMetadataWithSubject,
  });

  await logAuditEventOrThrow(tx, {
    actor: { userId, userRole },
    action: "MEMBER_ACTIVATED",
    entity: { type: "CommitteeMembership", id: membershipId },
    before: { status: "CONFIRMED" },
    after: activatedSnapshot,
    metadata: {
      ...auditMetadataWithSubject,
      ...seatActivationAuditMetadata(activation),
    },
  });

  return { kind: "accepted" };
}

/** Rejects a SUBMITTED membership with race-safe conditional update. */
export async function rejectSubmittedMembership(
  tx: Prisma.TransactionClient,
  params: RejectSubmittedMembershipParams,
): Promise<RejectSubmittedMembershipResult> {
  const {
    membershipId,
    actor,
    meetingRecordId,
    rejectionNote,
    auditMetadata,
  } = params;
  const { userId, userRole } = actor;

  const membership = await tx.committeeMembership.findUnique({
    where: { id: membershipId },
  });

  if (!membership) {
    return { kind: "notFound" };
  }

  const beforeSnapshot = {
    status: "SUBMITTED" as const,
    rejectedAt: membership.rejectedAt,
    rejectionNote: membership.rejectionNote,
    meetingRecordId: membership.meetingRecordId,
  };

  const left = await writeMembershipLeavingSubmitted(
    tx,
    membership,
    {
      status: "REJECTED",
      rejectedAt: new Date(),
      ...(meetingRecordId !== undefined ? { meetingRecordId } : {}),
      ...(rejectionNote !== undefined ? { rejectionNote } : {}),
    },
    { onlyIfSubmitted: true },
  );

  if (!left) {
    return { kind: "notSubmitted" };
  }

  if (left.unpairedReport) {
    await rejectPairedExitReport(
      tx,
      left.unpairedReport,
      membershipId,
      actor,
      auditMetadata,
    );
  }

  const now = new Date();
  const rejectSubject = await fetchMembershipAuditSubject(tx, {
    voterRecordId: membership.voterRecordId,
    committeeListId: membership.committeeListId,
    termId: membership.termId,
  });

  await logAuditEventOrThrow(tx, {
    actor: { userId, userRole },
    action: "MEMBER_REJECTED",
    entity: { type: "CommitteeMembership", id: membershipId },
    before: beforeSnapshot,
    after: {
      status: "REJECTED",
      rejectedAt: now.toISOString(),
      rejectionNote: rejectionNote ?? null,
      meetingRecordId: meetingRecordId ?? membership.meetingRecordId,
    },
    metadata: mergeAuditMetadata(auditMetadata, rejectSubject),
  });

  return { kind: "rejected" };
}

/** Why a single accept or reject didn't go through. */
export type MembershipDecisionFailure =
  | Exclude<ConfirmSubmittedMembershipResult, { kind: "accepted" }>
  | Exclude<RejectSubmittedMembershipResult, { kind: "rejected" }>
  | { kind: "pairedExitReportChanged" };

export type MembershipDecisionError = {
  status: 400 | 404 | 409 | 422;
  /** One line for a per-item result (meeting decisions). */
  message: string;
  /** The response body of a single-decision route (handleRequest). */
  body: { error: string; reasons?: string[] };
};

function plainError(
  status: MembershipDecisionError["status"],
  message: string,
): MembershipDecisionError {
  return { status, message, body: { error: message } };
}

/** The status and message for a failed decision, shared by every decision route. */
export function membershipDecisionError(
  failure: MembershipDecisionFailure,
): MembershipDecisionError {
  switch (failure.kind) {
    case "notFound":
      return plainError(404, "Committee membership request not found");
    case "notSubmitted":
      return plainError(
        400,
        "This membership is not in a pending (SUBMITTED) state",
      );
    case "anotherCommittee":
      return {
        status: 422,
        message: ALREADY_IN_ANOTHER_COMMITTEE_ERROR,
        body: { error: "INELIGIBLE", reasons: ["ALREADY_IN_ANOTHER_COMMITTEE"] },
      };
    case "atCapacity":
      return {
        status: 422,
        message: "Committee is at capacity",
        body: { error: "INELIGIBLE", reasons: ["CAPACITY"] },
      };
    case "replacementTargetInvalid":
      return plainError(422, "Replacement target not found or no longer active");
    case "replacementExitIncomplete":
      return plainError(422, failure.message);
    case "pairedExitReportChanged":
      return plainError(409, MEMBER_CHANGED_MESSAGE);
  }
}

/**
 * The decision failure a thrown error stands for (a changed paired report, or
 * the one-active-membership-per-term index), or null for an unexpected error.
 */
export function membershipDecisionFailureFromError(
  error: unknown,
): MembershipDecisionFailure | null {
  if (error instanceof PairedExitReportChanged) {
    return { kind: "pairedExitReportChanged" };
  }
  if (isActiveMembershipPerTermConflict(error)) {
    return { kind: "anotherCommittee" };
  }
  return null;
}
