/**
 * Turning a Leader's validated exit fields into what `fileExitReport` stores
 * and what its `MEMBER_EXIT_REPORTED` audit row records. Shared by the
 * standalone report (`/api/committee/exitReport`) and a replacement's outgoing
 * half (`/api/committee/requestAdd`, ticket 09).
 */

import type {
  ExitReportKind,
  RemovalReason,
  ResignationMethod,
} from "@prisma/client";
import { calendarDateToDb } from "@voter-file-tool/shared-validators";
import { blankToNull } from "~/lib/blankToNull";
import type { ExitReportFields } from "~/lib/validations/committee";
import type { ExitReportInput } from "~/app/api/lib/membershipExit";
import type { ResignationLetter } from "~/lib/resignationLetter";
import { ACTIVE_MEMBERSHIP_STATUS } from "~/app/api/lib/committeeValidation";

/**
 * Only the chosen kind's fields; notes either way. `letter` is a resignation's
 * uploaded letter, already checked and copied; dropped for a removal.
 */
export function toExitReportInput(
  fields: ExitReportFields,
  reportedById: string,
  letter: ResignationLetter | null = null,
): ExitReportInput {
  const isResignation = fields.kind === "RESIGNATION";
  return {
    kind: fields.kind,
    reportedById,
    resignationDateReceived:
      isResignation && fields.resignationDateReceived
        ? calendarDateToDb(fields.resignationDateReceived)
        : null,
    resignationMethod: isResignation ? (fields.resignationMethod ?? null) : null,
    removalReason: isResignation ? null : (fields.removalReason ?? null),
    removalNotes: blankToNull(fields.removalNotes),
    letter: isResignation ? letter : null,
  };
}

/** `afterValue` of a `MEMBER_EXIT_REPORTED` row. */
export function exitReportedAuditValue(
  reportedAt: Date,
  input: ExitReportInput,
): Record<string, unknown> {
  return {
    status: ACTIVE_MEMBERSHIP_STATUS,
    exitReportedAt: reportedAt.toISOString(),
    exitReportedKind: input.kind,
    ...(input.removalReason ? { removalReason: input.removalReason } : {}),
    ...(input.removalNotes ? { removalNotes: input.removalNotes } : {}),
    // "YYYY-MM-DD": `toExitReportInput` parses it as UTC midnight, so this
    // round-trips to what the Leader sent.
    ...(input.resignationDateReceived
      ? {
          resignationDateReceived: input.resignationDateReceived
            .toISOString()
            .slice(0, 10),
        }
      : {}),
    ...(input.resignationMethod
      ? { resignationMethod: input.resignationMethod }
      : {}),
  };
}

/**
 * A pending report as audit rows record it before a write changes it: the
 * `beforeValue` of `MEMBER_EXIT_REPORT_REJECTED`, and of a
 * `MEMBER_EXIT_REPORTED` that rewrites an existing report.
 */
export function pendingExitReportAuditValue(row: {
  exitReportedAt: Date;
  exitReportedKind: ExitReportKind | null;
  removalReason: RemovalReason | null;
  removalNotes: string | null;
  resignationDateReceived: Date | null;
  resignationMethod: ResignationMethod | null;
  replacementMembershipId: string | null;
}): Record<string, unknown> {
  return {
    status: ACTIVE_MEMBERSHIP_STATUS,
    exitReportedAt: row.exitReportedAt.toISOString(),
    exitReportedKind: row.exitReportedKind,
    removalReason: row.removalReason,
    removalNotes: row.removalNotes,
    resignationDateReceived: row.resignationDateReceived
      ? row.resignationDateReceived.toISOString().slice(0, 10)
      : null,
    resignationMethod: row.resignationMethod,
    ...(row.replacementMembershipId
      ? { replacementMembershipId: row.replacementMembershipId }
      : {}),
  };
}
