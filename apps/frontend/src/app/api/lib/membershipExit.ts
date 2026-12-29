/**
 * Every write that moves a CommitteeMembership out of ACTIVE or out of
 * SUBMITTED, plus the Exit Report writes (file, reject) that live on the same
 * columns. See docs/adr/0002-exit-reports-on-the-membership-row.md.
 *
 * The rules this module holds in one place:
 *
 * - An exit write sets the status, its timestamp, and **all four** exit fields
 *   (`resignationDateReceived`, `resignationMethod`, `removalReason`,
 *   `removalNotes`) explicitly, to the path's value or `null`. A Leader's
 *   reported details never survive as if they were recorded facts.
 * - The same write clears the three report fields (`exitReportedAt`,
 *   `exitReportedById`, `exitReportedKind`). The DB CHECK constraints are the
 *   backstop: a path that skips this helper and leaves a report on a
 *   non-ACTIVE row fails loudly.
 * - Writes are conditional on the row still being ACTIVE. Confirming a report
 *   also requires it to be exactly the report the Admin saw (409 otherwise);
 *   other exits supersede whatever report the row has when they land.
 * - The Resignation Letter columns (ticket 08) are cleared by every write
 *   here unless the exit says otherwise (`letter`). A cleared letter's file
 *   stays in R2 under `resignation-letters/<membershipId>/`.
 * - A replacement pairs a candidate's Submission with the outgoing member's
 *   report through `replacementMembershipId` on the outgoing row (ticket 09).
 *   It is part of the report: every write that clears the report clears it,
 *   and a CHECK constraint allows it only while the report is pending.
 * - Every write that moves a row out of SUBMITTED goes through
 *   `writeMembershipLeavingSubmitted`, which unpairs it, so the pairing only
 *   ever points at a SUBMITTED candidate.
 * - A write that moves a row out of ACTIVE resolves the member's pending
 *   eligibility flags, with an audit row each, so a flag never outlives the
 *   membership it questions.
 */

import { calendarDateFromDb } from "@voter-file-tool/shared-validators";
import {
  type CommitteeMembership,
  type ExitReportKind,
  type MembershipStatus,
  type Prisma,
  PrivilegeLevel,
  type RemovalReason,
  type ResignationMethod,
} from "@prisma/client";
import { ACTIVE_MEMBERSHIP_STATUS } from "~/app/api/lib/committeeValidation";
import {
  type MembershipSnapshot,
  snapshotToUpdate,
} from "~/app/api/lib/membershipSnapshot";
import { pendingExitReportAuditValue } from "~/app/api/lib/exitReportInput";
import {
  logAuditEventOrThrow,
  logAuditEventsOrThrow,
  SYSTEM_USER_ID,
} from "~/lib/auditLog";
import {
  type AuditMembershipSubject,
  mergeAuditMetadata,
} from "~/lib/auditMembershipSubject";
import {
  CLEARED_LETTER_FIELDS,
  letterColumns,
  type LetterColumns,
  type ResignationLetter,
} from "~/lib/resignationLetter";

export type MembershipExitFields = {
  resignationDateReceived: Date | null;
  resignationMethod: ResignationMethod | null;
  removalReason: RemovalReason | null;
  removalNotes: string | null;
};

/**
 * Columns this module owns; a path's `extra` may not write them. (The other
 * exit's timestamp is allowed: a discrepancy undo restores both.)
 */
type ExitOwnedColumn =
  | keyof MembershipExitFields
  | keyof typeof CLEARED_LETTER_FIELDS
  | "status"
  | "exitReportedAt"
  | "exitReportedById"
  | "exitReportedKind"
  | "replacementMembershipId";

export type MembershipExit = MembershipExitFields & {
  status: "RESIGNED" | "REMOVED";
  /**
   * `resignedAt` for RESIGNED, `removedAt` for REMOVED. Defaults to now; a
   * discrepancy undo passes the saved value (which may be null).
   */
  at?: Date | null;
  /** Other columns the path writes in the same update, e.g. `seatNumber: null`. */
  extra?: Omit<Prisma.CommitteeMembershipUncheckedUpdateInput, ExitOwnedColumn>;
  /**
   * Resignations only. `"keepReported"` keeps the pending report's letter
   * (confirm, or an Admin's Record resignation); a `ResignationLetter` is a
   * new upload. Omitted, the letter is cleared.
   */
  letter?: "keepReported" | ResignationLetter;
};

/** The report fields as they were on the row before a write cleared them. */
export type ClearedExitReport = {
  reportedById: string | null;
  /** ISO timestamp. */
  reportedAt: string;
  kind: ExitReportKind;
};

export type MembershipExitResult =
  | {
      kind: "written";
      /** The row after the write. */
      membership: CommitteeMembership;
      /** The pending report this write cleared, if there was one. */
      clearedReport: ClearedExitReport | null;
    }
  /**
   * Nothing written: the row is no longer ACTIVE, its report changed since it
   * was read, or it didn't match `expectedExitReportedAt`.
   */
  | { kind: "changed" };

/** The report fields, and the replacement pairing that belongs to the report. */
export const CLEARED_EXIT_REPORT_FIELDS = {
  exitReportedAt: null,
  exitReportedById: null,
  exitReportedKind: null,
  replacementMembershipId: null,
} as const satisfies Prisma.CommitteeMembershipUncheckedUpdateManyInput;

export const CLEARED_EXIT_FIELDS = {
  resignationDateReceived: null,
  resignationMethod: null,
  removalReason: null,
  removalNotes: null,
} as const satisfies MembershipExitFields;

/**
 * Everything an earlier cycle (activation, confirmation, exit, rejection,
 * petition, letter, meeting) left on a row that is starting a new one: a
 * resubmit, or a petition outcome on a row that wasn't ACTIVE. The caller
 * spreads it first and sets the new cycle's values after it.
 */
export const CLEARED_CYCLE_FIELDS = {
  activatedAt: null,
  confirmedAt: null,
  resignedAt: null,
  removedAt: null,
  rejectedAt: null,
  rejectionNote: null,
  ...CLEARED_EXIT_FIELDS,
  petitionVoteCount: null,
  petitionPrimaryDate: null,
  meetingRecordId: null,
  ...CLEARED_LETTER_FIELDS,
} as const satisfies Prisma.CommitteeMembershipUncheckedUpdateManyInput;

/**
 * The row as the caller read it. Every caller has already loaded the
 * membership and checked it is ACTIVE. The helper locks and rereads it before
 * writing so superseding exits do not depend on how often the report state
 * changed before the lock was acquired.
 */
export type ExitReportState = {
  id: string;
  exitReportedAt: Date | null;
  exitReportedById: string | null;
  exitReportedKind: ExitReportKind | null;
};

/** `select` for reads that feed `writeMembershipExit`. */
export const EXIT_REPORT_STATE_SELECT = {
  id: true,
  exitReportedAt: true,
  exitReportedById: true,
  exitReportedKind: true,
} as const satisfies Prisma.CommitteeMembershipSelect;

function toClearedReport(state: ExitReportState): ClearedExitReport | null {
  if (state.exitReportedAt == null || state.exitReportedKind == null) {
    return null;
  }
  return {
    reportedById: state.exitReportedById,
    reportedAt: state.exitReportedAt.toISOString(),
    kind: state.exitReportedKind,
  };
}

function sameInstant(a: Date | null, b: Date | null): boolean {
  if (a === null || b === null) return a === b;
  return a.getTime() === b.getTime();
}

function isRecordNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "P2025"
  );
}

/**
 * First tries the report state the caller read. Confirming is exact: a miss is
 * the caller's 409. A superseding exit locks and rereads after a miss, then
 * writes based only on `status = ACTIVE`. This keeps the common path cheap
 * while making report/reject/refile churn irrelevant once the lock is held.
 */
async function updateIfUnchanged(
  tx: Prisma.TransactionClient,
  state: ExitReportState,
  data: Prisma.CommitteeMembershipUncheckedUpdateInput & {
    status: MembershipStatus;
  },
  mode: "exact" | "supersede",
  decidingFlagId?: string,
): Promise<MembershipExitResult> {
  const result = await writeIfUnchanged(tx, state, data, mode);
  if (result.kind === "written") {
    await resolvePendingFlagsOfEndedMembership(
      tx,
      { id: state.id, status: data.status },
      decidingFlagId,
    );
  }
  return result;
}

async function writeIfUnchanged(
  tx: Prisma.TransactionClient,
  state: ExitReportState,
  data: Prisma.CommitteeMembershipUncheckedUpdateInput,
  mode: "exact" | "supersede",
): Promise<MembershipExitResult> {
  try {
    const membership = await tx.committeeMembership.update({
      where: {
        id: state.id,
        status: ACTIVE_MEMBERSHIP_STATUS,
        // `?? null`: an undefined filter would match any report.
        exitReportedAt: state.exitReportedAt ?? null,
      },
      data: { ...data, ...CLEARED_EXIT_REPORT_FIELDS },
    });
    return {
      kind: "written",
      membership,
      clearedReport: toClearedReport(state),
    };
  } catch (error) {
    if (!isRecordNotFound(error)) throw error;
    if (mode === "exact") return { kind: "changed" };
  }

  await tx.$queryRaw`
    SELECT "id"
    FROM "CommitteeMembership"
    WHERE "id" = ${state.id}
    FOR UPDATE
  `;
  const current = await tx.committeeMembership.findUnique({
    where: { id: state.id },
    select: { ...EXIT_REPORT_STATE_SELECT, status: true },
  });
  if (!current || current.status !== ACTIVE_MEMBERSHIP_STATUS) {
    return { kind: "changed" };
  }

  // The row is locked and ACTIVE, so this write can't miss.
  const membership = await tx.committeeMembership.update({
    where: { id: current.id },
    data: { ...data, ...CLEARED_EXIT_REPORT_FIELDS },
  });
  return {
    kind: "written",
    membership,
    clearedReport: toClearedReport(current),
  };
}

function isJsonObject(
  value: Prisma.JsonValue | null,
): value is Prisma.JsonObject {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Resolves the pending eligibility flags of a membership that has just left
 * ACTIVE: the question they ask ("should this member be removed?") has no
 * subject any more. They end as `RESOLVED_BY_RESCAN` ("Auto-resolved"), the
 * state a rescan would later move them to, with `resolution:
 * "MEMBERSHIP_ENDED"` in their details, and one system audit row each.
 * `decidingFlagId` is the flag whose confirmation is this exit; its caller
 * records that decision itself.
 */
async function resolvePendingFlagsOfEndedMembership(
  tx: Prisma.TransactionClient,
  membership: { id: string; status: MembershipStatus },
  decidingFlagId: string | undefined,
): Promise<void> {
  const pending = await tx.eligibilityFlag.findMany({
    where: {
      membershipId: membership.id,
      status: "PENDING",
      ...(decidingFlagId ? { id: { not: decidingFlagId } } : {}),
    },
    select: { id: true, reason: true, details: true },
  });
  if (pending.length === 0) return;

  const resolvedAt = new Date();
  const resolution = {
    resolution: "MEMBERSHIP_ENDED",
    resolutionTimestamp: resolvedAt.toISOString(),
    resolvedByActor: SYSTEM_USER_ID,
    membershipStatus: membership.status,
  };
  const resolved: typeof pending = [];
  for (const flag of pending) {
    const details = isJsonObject(flag.details)
      ? { ...flag.details, ...resolution }
      : flag.details != null
        ? { previousDetails: flag.details, ...resolution }
        : resolution;
    // The membership row is locked by the write above; the PENDING guard
    // still skips a flag a reviewer decided since the read.
    const { count } = await tx.eligibilityFlag.updateMany({
      where: { id: flag.id, status: "PENDING" },
      data: {
        status: "RESOLVED_BY_RESCAN",
        reviewedById: SYSTEM_USER_ID,
        reviewedAt: resolvedAt,
        details,
      },
    });
    if (count > 0) resolved.push(flag);
  }

  await logAuditEventsOrThrow(
    tx,
    resolved.map((flag) => ({
      actor: { userId: SYSTEM_USER_ID, userRole: PrivilegeLevel.Developer },
      action: "DISCREPANCY_RESOLVED" as const,
      entity: { type: "EligibilityFlag", id: flag.id },
      before: { status: "PENDING", reason: flag.reason },
      after: { status: "RESOLVED_BY_RESCAN", reason: flag.reason },
      metadata: {
        source: "membership_exit",
        decision: "auto_resolve",
        actorType: "system",
        actorUserId: SYSTEM_USER_ID,
        flagId: flag.id,
        reason: flag.reason,
        resolution: "MEMBERSHIP_ENDED",
        membershipId: membership.id,
        membershipStatus: membership.status,
      },
    })),
  );
}

/**
 * Audit metadata for an exit that wasn't the confirmation of the report it
 * cleared (decision 15): `{ supersededExitReport }`, or nothing.
 */
export function supersededExitReportMetadata(
  result: Extract<MembershipExitResult, { kind: "written" }>,
): { supersededExitReport?: ClearedExitReport } {
  return result.clearedReport
    ? { supersededExitReport: result.clearedReport }
    : {};
}

/**
 * Moves an ACTIVE membership to RESIGNED / REMOVED. The only way to write
 * those statuses.
 *
 * With `expectedExitReportedAt` (confirming an Exit Report), the row's
 * pending report must be exactly that one; a report rejected and filed again
 * in between is refused as `changed`.
 */
export async function writeMembershipExit(
  tx: Prisma.TransactionClient,
  state: ExitReportState,
  exit: MembershipExit,
  options: {
    expectedExitReportedAt?: Date;
    /**
     * The eligibility flag whose confirmation this exit is. The exit resolves
     * the member's other pending flags and leaves this one to the caller.
     */
    decidingFlagId?: string;
  } = {},
): Promise<MembershipExitResult> {
  if (
    options.expectedExitReportedAt !== undefined &&
    !sameInstant(state.exitReportedAt, options.expectedExitReportedAt)
  ) {
    return { kind: "changed" };
  }
  if (exit.status === "REMOVED" && exit.letter !== undefined) {
    throw new Error("Only a resignation can keep a letter");
  }
  const at = exit.at === undefined ? new Date() : exit.at;
  const mode =
    options.expectedExitReportedAt !== undefined ? "exact" : "supersede";
  return updateIfUnchanged(
    tx,
    state,
    {
      ...exit.extra,
      status: exit.status,
      ...(exit.status === "RESIGNED" ? { resignedAt: at } : { removedAt: at }),
      resignationDateReceived: exit.resignationDateReceived,
      resignationMethod: exit.resignationMethod,
      removalReason: exit.removalReason,
      removalNotes: exit.removalNotes,
      ...letterUpdate(exit.letter),
    },
    mode,
    options.decidingFlagId,
  );
}

/** The letter columns an exit writes: cleared, left as reported, or a new upload. */
function letterUpdate(
  letter: MembershipExit["letter"],
): Partial<LetterColumns> {
  if (letter === undefined) return CLEARED_LETTER_FIELDS;
  if (letter === "keepReported") return {};
  return letterColumns(letter);
}

/**
 * Moves an ACTIVE membership to a status that isn't an exit (a discrepancy
 * undo restoring SUBMITTED, REJECTED, …), clearing any pending report and
 * its letter in the same write.
 */
export async function writeMembershipLeavingActive(
  tx: Prisma.TransactionClient,
  state: ExitReportState,
  data: Omit<
    Prisma.CommitteeMembershipUncheckedUpdateInput,
    | "exitReportedAt"
    | "exitReportedById"
    | "exitReportedKind"
    | "replacementMembershipId"
    | "status"
    | keyof typeof CLEARED_LETTER_FIELDS
  > & { status: MembershipStatus },
): Promise<MembershipExitResult> {
  if (data.status === "RESIGNED" || data.status === "REMOVED") {
    throw new Error("Exit statuses must be written with writeMembershipExit");
  }
  return updateIfUnchanged(
    tx,
    state,
    { ...data, ...CLEARED_LETTER_FIELDS },
    "supersede",
  );
}

/**
 * Writes a petition win on a member who is ACTIVE and stays ACTIVE. A pending Exit Report stays
 * pending. The caller holds a lock on the row and has read it as ACTIVE.
 */
export async function writePetitionWinStayingActive(
  tx: Prisma.TransactionClient,
  membershipId: string,
  data: Pick<
    Prisma.CommitteeMembershipUncheckedUpdateInput,
    | "membershipType"
    | "seatNumber"
    | "petitionSeatNumber"
    | "petitionPrimaryDate"
    | "petitionVoteCount"
  >,
): Promise<CommitteeMembership> {
  return tx.committeeMembership.update({
    where: { id: membershipId, status: ACTIVE_MEMBERSHIP_STATUS },
    data,
  });
}

/**
 * Fixes the votes and date of a recorded petition result on a candidate's row. Does nothing when
 * the row no longer carries that result, such as a loser since added back to a committee.
 */
export async function correctPetitionVotes(
  tx: Prisma.TransactionClient,
  membershipId: string,
  recorded: { petitionPrimaryDate: Date; petitionVoteCount: number | null },
  corrected: { petitionPrimaryDate: Date; petitionVoteCount: number | null },
): Promise<void> {
  await tx.committeeMembership.updateMany({
    where: { id: membershipId, membershipType: "PETITIONED", ...recorded },
    data: corrected,
  });
}

/**
 * Puts a row back as an audited before-value held it, when a petition result is reopened. The
 * caller holds the row's lock and has checked that it hasn't changed since. A replacement pairing
 * comes back only while its candidate is still SUBMITTED. Eligibility flags that were resolved
 * when the member lost their seat stay resolved: the next scan raises them again.
 */
export async function restoreMembership(
  tx: Prisma.TransactionClient,
  membershipId: string,
  snapshot: MembershipSnapshot,
): Promise<CommitteeMembership> {
  const candidateId = snapshot.replacementMembershipId;
  const stillPaired =
    typeof candidateId === "string" &&
    (await tx.committeeMembership.count({
      where: { id: candidateId, status: "SUBMITTED" },
    })) > 0;
  const membership = await tx.committeeMembership.update({
    where: { id: membershipId },
    data: {
      ...snapshotToUpdate(snapshot),
      ...(stillPaired ? {} : { replacementMembershipId: null }),
    },
  });
  if (membership.status !== ACTIVE_MEMBERSHIP_STATUS) {
    await resolvePendingFlagsOfEndedMembership(tx, membership, undefined);
  }
  return membership;
}

/** Empties the seats of rows about to be restored, so none goes back to a seat still held. */
export async function vacateSeatsBeforeRestore(
  tx: Prisma.TransactionClient,
  membershipIds: string[],
): Promise<void> {
  await tx.committeeMembership.updateMany({
    where: { id: { in: membershipIds }, status: ACTIVE_MEMBERSHIP_STATUS },
    data: { seatNumber: null },
  });
}

/**
 * Points a pending report at its replacement candidate again, after the petition result that
 * unpaired them is reopened. Does nothing when the report has changed since.
 */
export async function restoreReplacementPairing(
  tx: Prisma.TransactionClient,
  outgoing: { membershipId: string; exitReportedAt: Date },
  candidateId: string,
): Promise<void> {
  await tx.committeeMembership.updateMany({
    where: {
      id: outgoing.membershipId,
      status: ACTIVE_MEMBERSHIP_STATUS,
      exitReportedAt: outgoing.exitReportedAt,
      replacementMembershipId: null,
    },
    data: { replacementMembershipId: candidateId },
  });
}

export type ExitReportInput = MembershipExitFields & {
  kind: ExitReportKind;
  reportedById: string;
  /** A resignation's uploaded letter, already checked and copied; null for none. */
  letter: ResignationLetter | null;
};

/**
 * Every report field, exit field and letter column, as a report writes them.
 * A report without a letter clears any letter the row had.
 */
function reportData(report: ExitReportInput, reportedAt: Date) {
  if (report.letter && report.kind !== "RESIGNATION") {
    throw new Error("Only a resignation report can carry a letter");
  }
  return {
    exitReportedAt: reportedAt,
    exitReportedById: report.reportedById,
    exitReportedKind: report.kind,
    resignationDateReceived: report.resignationDateReceived,
    resignationMethod: report.resignationMethod,
    removalReason: report.removalReason,
    removalNotes: report.removalNotes,
    ...(report.letter ? letterColumns(report.letter) : CLEARED_LETTER_FIELDS),
  } satisfies Prisma.CommitteeMembershipUncheckedUpdateManyInput;
}

/**
 * Files an Exit Report on an ACTIVE row with no pending report. The member
 * stays ACTIVE and seated. With `replacementMembershipId`, the report is the
 * outgoing half of a replacement. Returns the stored `exitReportedAt`, or null
 * when the row isn't ACTIVE or already has a report.
 */
export async function fileExitReport(
  tx: Prisma.TransactionClient,
  membershipId: string,
  report: ExitReportInput,
  options: { replacementMembershipId?: string } = {},
): Promise<Date | null> {
  const reportedAt = new Date();
  const { count } = await tx.committeeMembership.updateMany({
    where: {
      id: membershipId,
      status: ACTIVE_MEMBERSHIP_STATUS,
      exitReportedAt: null,
    },
    data: {
      ...reportData(report, reportedAt),
      replacementMembershipId: options.replacementMembershipId ?? null,
    },
  });
  return count === 0 ? null : reportedAt;
}

/**
 * Pairs a replacement candidate with the pending report the Leader saw, and,
 * with `report`, rewrites that report: every report and exit field (a
 * resignation keeps its letter, `rewriteData`), with a new
 * `exitReportedAt`, so an Admin looking at the old report can't confirm the
 * new one. Conditional on the row still being ACTIVE with that report and
 * unpaired. Returns the row's `exitReportedAt` afterwards, or null when it
 * changed.
 */
export async function pairExitReportWithReplacement(
  tx: Prisma.TransactionClient,
  membershipId: string,
  {
    expectedExitReportedAt,
    replacementMembershipId,
    report,
  }: {
    expectedExitReportedAt: Date;
    replacementMembershipId: string;
    report?: ExitReportInput;
  },
): Promise<Date | null> {
  const reportedAt = report ? new Date() : expectedExitReportedAt;
  const { count } = await tx.committeeMembership.updateMany({
    where: {
      id: membershipId,
      status: ACTIVE_MEMBERSHIP_STATUS,
      exitReportedAt: expectedExitReportedAt,
      replacementMembershipId: null,
    },
    data: {
      ...(report ? rewriteData(report, reportedAt) : {}),
      replacementMembershipId,
    },
  });
  return count === 0 ? null : reportedAt;
}

/**
 * A rewrite of the pending report the Leader saw: every report and exit field.
 * A rewrite that is still a resignation and brings no letter keeps the one
 * the report has (the Replace flow has no upload); one that becomes a removal
 * clears it, since a letter belongs only to a resignation.
 */
function rewriteData(report: ExitReportInput, reportedAt: Date) {
  const data = reportData(report, reportedAt);
  if (report.kind !== "RESIGNATION" || report.letter) return data;
  const {
    resignationLetterKey: _key,
    resignationLetterContentType: _contentType,
    resignationLetterFileName: _fileName,
    ...withoutLetter
  } = data;
  return withoutLetter;
}

/** Statuses a row can leave SUBMITTED for. RESIGNED and REMOVED are exits from ACTIVE. */
export type StatusLeavingSubmitted = Exclude<
  MembershipStatus,
  "SUBMITTED" | "RESIGNED" | "REMOVED"
>;

export type LeftSubmitted = {
  /** The row after the write. */
  membership: CommitteeMembership;
  /**
   * The outgoing member's row whose Exit Report was paired with this one, as
   * read before it was unpaired; its report is still pending. Null when the
   * row wasn't a replacement candidate.
   */
  unpairedReport: CommitteeMembership | null;
};

type LeavingSubmittedData = Omit<
  Prisma.CommitteeMembershipUncheckedUpdateInput,
  | "status"
  | "exitReportedAt"
  | "exitReportedById"
  | "exitReportedKind"
  | "replacementMembershipId"
> & { status: StatusLeavingSubmitted };

/**
 * Moves a membership row out of SUBMITTED: an accept or activation (ACTIVE), a
 * reject, a lost or tied petition. Every such write goes through here, so a
 * replacement candidate is always unpaired: whatever report points at the row
 * loses its `replacementMembershipId` and stays pending as an ordinary report.
 * (When the candidate is accepted, the outgoing member's exit has already
 * cleared the pairing.) The pairing therefore only ever points at a SUBMITTED
 * row.
 *
 * Callers that read `row` without a lock pass whatever they read, which may
 * not be SUBMITTED (a REJECTED row reactivated by a bulk import) or may be
 * stale. The write is unconditional, and the unpair always runs after it: the
 * write locks the row, so a concurrent resubmit that pairs it either lands
 * first (and is unpaired here) or waits and then misses its conditional
 * write. With `onlyIfSubmitted`, the write requires the row to still be
 * SUBMITTED and returns null, writing nothing, when it isn't.
 */
export async function writeMembershipLeavingSubmitted(
  tx: Prisma.TransactionClient,
  row: { id: string },
  data: LeavingSubmittedData,
): Promise<LeftSubmitted>;
export async function writeMembershipLeavingSubmitted(
  tx: Prisma.TransactionClient,
  row: { id: string },
  data: LeavingSubmittedData,
  options: { onlyIfSubmitted: true },
): Promise<LeftSubmitted | null>;
export async function writeMembershipLeavingSubmitted(
  tx: Prisma.TransactionClient,
  row: { id: string },
  data: LeavingSubmittedData,
  options: { onlyIfSubmitted?: boolean } = {},
): Promise<LeftSubmitted | null> {
  let membership: CommitteeMembership;
  try {
    membership = await tx.committeeMembership.update({
      where: {
        id: row.id,
        ...(options.onlyIfSubmitted ? { status: "SUBMITTED" as const } : {}),
      },
      data,
    });
  } catch (error) {
    if (options.onlyIfSubmitted && isRecordNotFound(error)) return null;
    throw error;
  }
  const unpairedReport = await tx.committeeMembership.findUnique({
    where: { replacementMembershipId: row.id },
  });
  if (unpairedReport) {
    await tx.committeeMembership.updateMany({
      where: { replacementMembershipId: row.id },
      data: { replacementMembershipId: null },
    });
  }
  return { membership, unpairedReport };
}

/**
 * Rejects the pending report the Admin saw: clears the report, the four exit
 * fields, the letter and any replacement pairing, leaving the member ACTIVE.
 * False when the row changed.
 */
export async function clearRejectedExitReport(
  tx: Prisma.TransactionClient,
  membershipId: string,
  expectedExitReportedAt: Date,
): Promise<boolean> {
  const { count } = await tx.committeeMembership.updateMany({
    where: {
      id: membershipId,
      status: ACTIVE_MEMBERSHIP_STATUS,
      exitReportedAt: expectedExitReportedAt,
    },
    data: {
      ...CLEARED_EXIT_REPORT_FIELDS,
      ...CLEARED_EXIT_FIELDS,
      ...CLEARED_LETTER_FIELDS,
    },
  });
  return count > 0;
}

/** The pending report as read, which the rejection's audit row records. */
export type PendingExitReportRow = {
  id: string;
  exitReportedAt: Date;
  exitReportedById: string | null;
  exitReportedKind: ExitReportKind | null;
  removalReason: RemovalReason | null;
  removalNotes: string | null;
  resignationDateReceived: Date | null;
  resignationMethod: ResignationMethod | null;
  replacementMembershipId: string | null;
};

/**
 * Rejects exactly the pending report `row` was read with
 * (`clearRejectedExitReport`) and audits it as `MEMBER_EXIT_REPORT_REJECTED`:
 * the Admin's reject, and a replacement candidate's reject taking its paired
 * report with it. `metadata` is the path's own (reason, note, …); the
 * reporter and report time are added here. False, with nothing audited, when
 * the row changed.
 */
export async function rejectExitReport(
  tx: Prisma.TransactionClient,
  row: PendingExitReportRow,
  actor: { userId: string; userRole: PrivilegeLevel },
  metadata: Record<string, unknown>,
  subject: AuditMembershipSubject,
): Promise<boolean> {
  if (!(await clearRejectedExitReport(tx, row.id, row.exitReportedAt))) {
    return false;
  }
  await logAuditEventOrThrow(tx, {
    actor: actor,
    action: "MEMBER_EXIT_REPORT_REJECTED",
    entity: { type: "CommitteeMembership", id: row.id },
    before: pendingExitReportAuditValue(row),
    after: { status: ACTIVE_MEMBERSHIP_STATUS },
    metadata: mergeAuditMetadata(
      {
        ...metadata,
        reportedById: row.exitReportedById,
        reportedAt: row.exitReportedAt.toISOString(),
      },
      subject,
    ),
  });
  return true;
}

type ReportedExitRow = MembershipExitFields & {
  exitReportedKind: ExitReportKind | null;
};

/**
 * The exit a pending report records when an Admin confirms it (or accepts the
 * replacement it is paired with), exactly as reported, letter included, with
 * the audit's after-values. `incomplete` for a report filed
 * before the kind's details were required (SRS §6.5): it can only be rejected.
 */
export function reportedExit(
  row: ReportedExitRow,
):
  | { kind: "ok"; exit: MembershipExit; afterValue: Record<string, unknown> }
  | { kind: "incomplete"; message: string } {
  const notes = row.removalNotes;
  if (row.exitReportedKind === "RESIGNATION") {
    const { resignationDateReceived, resignationMethod } = row;
    if (!resignationDateReceived || !resignationMethod) {
      return {
        kind: "incomplete",
        message:
          "This report is missing the date received or the method. Reject it so the Leader can report it again.",
      };
    }
    return {
      kind: "ok",
      exit: {
        status: "RESIGNED",
        resignationDateReceived,
        resignationMethod,
        removalReason: null,
        removalNotes: notes,
        // The report's letter becomes the recorded one (ticket 08).
        letter: "keepReported",
      },
      afterValue: {
        status: "RESIGNED",
        resignationDateReceived: calendarDateFromDb(resignationDateReceived),
        resignationMethod,
        ...(notes ? { removalNotes: notes } : {}),
      },
    };
  }
  const { removalReason } = row;
  if (!removalReason) {
    return {
      kind: "incomplete",
      message:
        "This report has no reason. Reject it so the Leader can report it again.",
    };
  }
  return {
    kind: "ok",
    exit: {
      status: "REMOVED",
      resignationDateReceived: null,
      resignationMethod: null,
      removalReason,
      removalNotes: notes,
    },
    afterValue: {
      status: "REMOVED",
      removalReason,
      ...(notes ? { removalNotes: notes } : {}),
    },
  };
}
