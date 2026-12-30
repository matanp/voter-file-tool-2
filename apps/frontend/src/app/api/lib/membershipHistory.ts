/**
 * Membership history for one committee, assembled from `AuditLog`.
 *
 * `AuditLog` is the only complete source: `CommitteeMembership` is one row per
 * (voter, committee, term) and re-adds null out the prior lifecycle columns,
 * so anything before the latest cycle survives only in the audit rows. Rows
 * are fetched by `entityType` + `entityId` over the committee's membership
 * ids (index-backed, and it reaches rows written before `metadata.subject`
 * existed). See .scratch/committees-workspace/history-inventory.md §2–§4.
 *
 * Privilege: the caller says whether the reader is Admin. Admin-only fields
 * (actor name, voter id, free-text notes/reasons, override rationale,
 * replacement links, meeting notes) are omitted — never nulled — otherwise.
 * Petition results (won/lost/tie, vote counts, primary dates) are Admin-only
 * too: non-Admins get no `petition_outcome` events, and a petition win shows
 * as a plain `activated` event with `source: "other"` (see
 * .scratch/leader-petition-visibility/issues/01-…md).
 */

import type {
  AuditAction,
  MeetingType,
  Prisma,
  PrivilegeLevel,
} from "@prisma/client";
import {
  ExitReportKind,
  MembershipStatus,
  MembershipType,
  RemovalReason,
  ResignationMethod,
} from "@prisma/client";
import { z } from "zod";
import prisma from "~/lib/prisma";
import { letterOnRow, type LetterColumns } from "~/lib/resignationLetter";
import {
  formatVoterName,
  calendarDateFromDb,
  readStoredCalendarDate,
} from "@voter-file-tool/shared-validators";
import {
  findReopenedResults,
  isWinOfReopenedResult,
} from "~/app/api/lib/reopenedPetitionResults";
import {
  type HistoryEvent,
  type HistorySource,
  historySourceSchema,
} from "~/lib/validations/committee";

/** The audit actions that describe a membership's lifecycle. */
export const MEMBERSHIP_HISTORY_ACTIONS = [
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
] as const satisfies readonly AuditAction[];

export const MEMBERSHIP_ENTITY_TYPE = "CommitteeMembership";

// --- Lenient readers for the JSON columns ------------------------------------
// Each field is parsed on its own (`.catch(undefined)`) so one malformed value
// in an old row cannot hide the whole event.

const optionalString = z.string().optional().catch(undefined);
const optionalNullableString = z
  .string()
  .nullable()
  .optional()
  .catch(undefined);
const optionalNullableInt = z
  .number()
  .int()
  .nullable()
  .optional()
  .catch(undefined);

const auditSubjectSchema = z
  .object({
    memberName: optionalString,
    voterRecordId: optionalString,
    seatNumber: optionalNullableInt,
  })
  .catch({});

const auditMetadataSchema = z
  .object({
    source: optionalString,
    reason: optionalString,
    meetingRecordId: optionalNullableString,
    replacementMembershipId: optionalString,
    /**
     * MEMBER_SUBMITTED: a replacement's outgoing member (VRCNUM). Written by
     * requestAdd since ticket 09, and backfilled onto earlier submissions from
     * the `submissionMetadata.removeMemberId` they used to carry.
     */
    removeMemberId: optionalString,
    overrideReason: optionalString,
    eligibilityWarnings: z.array(z.unknown()).optional().catch(undefined),
    /** PETITION_RECORDED (per candidate) */
    outcome: optionalString,
    seatNumber: optionalNullableInt,
    primaryDate: optionalString,
    voteCount: optionalNullableInt,
    /** MEMBER_EXIT_REPORT_REJECTED */
    rejectionNote: optionalString,
    subject: auditSubjectSchema,
  })
  .catch({ subject: {} });

const afterValueSchema = z
  .object({
    status: optionalString,
    seatNumber: optionalNullableInt,
    membershipType: z
      .nativeEnum(MembershipType)
      .nullable()
      .optional()
      .catch(undefined),
    meetingRecordId: optionalNullableString,
    rejectionNote: optionalNullableString,
    resignationDateReceived: optionalString,
    resignationMethod: z
      .nativeEnum(ResignationMethod)
      .optional()
      .catch(undefined),
    resignationReason: z.nativeEnum(RemovalReason).optional().catch(undefined),
    removalReason: z.nativeEnum(RemovalReason).optional().catch(undefined),
    removalNotes: optionalString,
    exitReportedKind: z.nativeEnum(ExitReportKind).optional().catch(undefined),
  })
  .catch({});

/** MEMBER_EXIT_REPORT_REJECTED keeps the rejected report's kind in its before-value. */
const beforeValueSchema = z
  .object({
    exitReportedKind: z.nativeEnum(ExitReportKind).optional().catch(undefined),
  })
  .catch({});

// --- Inputs ------------------------------------------------------------------

export type HistoryAuditRow = {
  id: string;
  action: AuditAction;
  entityId: string;
  timestamp: Date;
  userRole: PrivilegeLevel;
  beforeValue: Prisma.JsonValue | null;
  afterValue: Prisma.JsonValue | null;
  metadata: Prisma.JsonValue | null;
  user: { name: string | null } | null;
};

/**
 * The current membership row, used to fill what the audit row lacks (names,
 * linked members). Its petition columns are deliberately absent: they hold
 * only the latest cycle, so an older `petition_outcome` must not read them.
 */
export type HistoryMembershipRow = LetterColumns & {
  id: string;
  voterRecordId: string;
  seatNumber: number | null;
  submissionMetadata: Prisma.JsonValue | null;
  voterRecord: {
    firstName: string | null;
    middleInitial: string | null;
    lastName: string | null;
    suffixName: string | null;
  };
  /** With the letter columns, for the Admin's "View letter" on a resignation. */
  status: MembershipStatus;
};

export type HistoryMeetingRow = {
  id: string;
  meetingDate: Date;
  meetingType: MeetingType;
  notes: string | null;
};

export type BuildHistoryOptions = {
  isAdmin: boolean;
  membershipsById: ReadonlyMap<string, HistoryMembershipRow>;
  membershipsByVoterRecordId: ReadonlyMap<string, HistoryMembershipRow>;
  meetingsById: ReadonlyMap<string, HistoryMeetingRow>;
  /**
   * Memberships whose newest resignation has been seen. Shared across batches
   * so only the newest one links the letter; rows arrive newest first.
   */
  resignationsSeen?: Set<string>;
  /** `findReopenedResults` of the committee. A win in one of these isn't an activation. */
  reopenedResults?: ReadonlySet<string>;
};

const submissionMetadataSchema = z
  .object({
    requestNotes: optionalString,
  })
  .catch({});

function memberDisplayName(row: HistoryMembershipRow | undefined): string {
  if (!row) return "";
  return formatVoterName(row.voterRecord) || row.voterRecordId;
}

/** Omits `key` unless the reader is Admin; Admin-only fields are absent, not null. */
function adminOnly<T>(isAdmin: boolean, value: T | undefined): T | undefined {
  return isAdmin ? value : undefined;
}

function toSource(
  metadata: z.infer<typeof auditMetadataSchema>,
  hasMeeting: boolean,
): HistorySource {
  if (metadata.source !== undefined) {
    const parsed = historySourceSchema.safeParse(metadata.source);
    return parsed.success ? parsed.data : "other";
  }
  return hasMeeting ? "meeting" : "manual";
}

function toOutcome(
  metadata: z.infer<typeof auditMetadataSchema>,
  after: z.infer<typeof afterValueSchema>,
): "won" | "lost" | "tie" | undefined {
  switch (metadata.outcome) {
    case "WON":
    case "UNOPPOSED":
      return "won";
    case "LOST":
      return "lost";
    case "TIE":
      return "tie";
  }
  // Compensating rows (discrepancy undo) carry only the resulting status.
  switch (after.status) {
    case "ACTIVE":
      return "won";
    case "PETITIONED_LOST":
      return "lost";
    case "PETITIONED_TIE":
      return "tie";
  }
  return undefined;
}

// Admin-only fields are left `undefined` for other readers; JSON serialization
// drops them, so the body omits the key rather than sending null.

/**
 * Turns audit rows (newest first) into history events, newest first.
 *
 * - `MEMBER_CONFIRMED` + `MEMBER_ACTIVATED` from one accept collapse into one
 *   `confirmed` event keyed on the CONFIRMED row; the ACTIVATED sibling is
 *   recognised by the `meetingRecordId` in its after-value (only accept
 *   writes it there).
 * - `MEMBER_ACTIVATED` from an Admin's direct add may name a meeting in its
 *   metadata; it stays an `activated` event carrying that meeting.
 * - `MEMBER_ACTIVATED` from a petition win is folded into `petition_outcome`
 *   for Admins. Non-Admins never see petition results: `PETITION_*`
 *   rows are dropped, and that ACTIVATED row becomes a plain `activated`
 *   event with `source: "other"` and no petition fields.
 * - The committee's own `PETITION_*` rows are not queried; one event per
 *   candidate comes from the membership-entity rows.
 */
export function buildHistoryEvents(
  rows: readonly HistoryAuditRow[],
  options: BuildHistoryOptions,
): HistoryEvent[] {
  const { isAdmin, membershipsById, membershipsByVoterRecordId, meetingsById } =
    options;
  const resignationsSeen = options.resignationsSeen ?? new Set<string>();
  const events: HistoryEvent[] = [];

  const memberFor = (
    row: HistoryMembershipRow | undefined,
    subject: z.infer<typeof auditSubjectSchema>,
    seatNumber: number | null | undefined,
  ) => {
    const voterRecordId = subject.voterRecordId ?? row?.voterRecordId;
    return {
      name: subject.memberName ?? memberDisplayName(row),
      seatNumber: seatNumber ?? subject.seatNumber ?? null,
      voterRecordId: adminOnly(isAdmin, voterRecordId),
    };
  };

  const meetingFor = (meetingRecordId: string | null | undefined) => {
    if (!meetingRecordId) return undefined;
    const meeting = meetingsById.get(meetingRecordId);
    if (!meeting) return undefined;
    return {
      id: meeting.id,
      meetingDate: calendarDateFromDb(meeting.meetingDate),
      meetingType: meeting.meetingType,
      notes: adminOnly(isAdmin, meeting.notes),
    };
  };

  for (const row of rows) {
    const metadata = auditMetadataSchema.parse(row.metadata ?? {});
    const after = afterValueSchema.parse(row.afterValue ?? {});
    const membership = membershipsById.get(row.entityId);
    const meetingRecordId = after.meetingRecordId ?? metadata.meetingRecordId;
    const meeting = meetingFor(meetingRecordId);

    const base = {
      id: row.id,
      at: row.timestamp.toISOString(),
      actor: {
        role: row.userRole,
        name: adminOnly(isAdmin, row.user?.name ?? null),
      },
      member: memberFor(membership, metadata.subject, after.seatNumber),
      source: toSource(metadata, meeting !== undefined),
    };

    switch (row.action) {
      case "MEMBER_SUBMITTED": {
        const submission = submissionMetadataSchema.parse(
          membership?.submissionMetadata ?? {},
        );
        const target = metadata.removeMemberId
          ? membershipsByVoterRecordId.get(metadata.removeMemberId)
          : undefined;
        events.push({
          ...base,
          kind: "submitted",
          requestNotes: adminOnly(isAdmin, submission.requestNotes),
          replacementFor: adminOnly(
            isAdmin,
            target ? memberFor(target, {}, target.seatNumber) : undefined,
          ),
        });
        break;
      }
      case "MEMBER_REJECTED":
        events.push({
          ...base,
          kind: "rejected",
          meeting,
          rejectionNote: adminOnly(isAdmin, after.rejectionNote),
          systemReason: adminOnly(
            isAdmin,
            metadata.reason === "capacity" ? ("capacity" as const) : undefined,
          ),
        });
        break;
      case "MEMBER_CONFIRMED":
        events.push({
          ...base,
          kind: "confirmed",
          meeting,
          membershipType: after.membershipType ?? null,
        });
        break;
      case "MEMBER_ACTIVATED":
        // Sibling of a CONFIRMED row (accept) or of a PETITION_RECORDED row.
        if (after.meetingRecordId != null) break;
        if (metadata.source === "petition_outcome") {
          if (isAdmin) break; // Admins see the petition_outcome event instead.
          if (isWinOfReopenedResult(row.metadata, options.reopenedResults ?? new Set())) {
            break;
          }
          // POLICY: petition results are Admin-only. A Leader sees that the
          // member was activated, with nothing that names the petition.
          events.push({
            ...base,
            kind: "activated",
            source: "other",
            membershipType: undefined,
          });
          break;
        }
        events.push({
          ...base,
          kind: "activated",
          meeting,
          membershipType: after.membershipType,
          overrideReason: adminOnly(isAdmin, metadata.overrideReason),
          eligibilityWarnings: adminOnly(isAdmin, metadata.eligibilityWarnings),
        });
        break;
      case "MEMBER_RESIGNED": {
        // POLICY: a recorded resignation's letter is Admin-only (ticket 08).
        // It belongs to the membership's newest resignation, if still RESIGNED.
        let letter;
        if (membership && !resignationsSeen.has(membership.id)) {
          resignationsSeen.add(membership.id);
          const onRow = letterOnRow(membership);
          if (isAdmin && membership.status === MembershipStatus.RESIGNED && onRow) {
            letter = { membershipId: membership.id, fileName: onRow.fileName };
          }
        }
        const incoming = metadata.replacementMembershipId
          ? membershipsById.get(metadata.replacementMembershipId)
          : undefined;
        events.push({
          ...base,
          kind: "resigned",
          effectiveDate:
            readStoredCalendarDate(after.resignationDateReceived) ?? undefined,
          letter,
          method: adminOnly(isAdmin, after.resignationMethod),
          reason: adminOnly(
            isAdmin,
            after.removalReason ?? after.resignationReason,
          ),
          notes: adminOnly(isAdmin, after.removalNotes),
          replacedBy: adminOnly(
            isAdmin,
            incoming ? memberFor(incoming, {}, incoming.seatNumber) : undefined,
          ),
        });
        break;
      }
      case "MEMBER_REMOVED": {
        const incoming = metadata.replacementMembershipId
          ? membershipsById.get(metadata.replacementMembershipId)
          : undefined;
        events.push({
          ...base,
          kind: "removed",
          reason: adminOnly(isAdmin, after.removalReason),
          notes: adminOnly(isAdmin, after.removalNotes),
          replacedBy: adminOnly(
            isAdmin,
            incoming ? memberFor(incoming, {}, incoming.seatNumber) : undefined,
          ),
        });
        break;
      }
      case "MEMBER_EXIT_REPORTED":
        if (after.exitReportedKind === undefined) break; // nothing to say
        events.push({
          ...base,
          kind: "exit_reported",
          exitKind: after.exitReportedKind,
          reason: adminOnly(isAdmin, after.removalReason),
          notes: adminOnly(isAdmin, after.removalNotes),
        });
        break;
      case "MEMBER_EXIT_REPORT_REJECTED":
        events.push({
          ...base,
          kind: "exit_report_rejected",
          exitKind: beforeValueSchema.parse(row.beforeValue ?? {})
            .exitReportedKind,
          rejectionNote: adminOnly(isAdmin, metadata.rejectionNote),
        });
        break;
      case "PETITION_RECORDED":
      case "PETITION_CORRECTED":
      case "PETITION_REOPENED": {
        // POLICY: petition outcomes are Admin-only (see the activated case).
        if (!isAdmin) break;
        const outcome = toOutcome(metadata, after);
        if (outcome === undefined) break; // nothing recoverable; do not fake it
        // Seat and primary date come only from this row: the membership row's
        // petition columns belong to its latest cycle, not necessarily this one.
        events.push({
          ...base,
          kind: "petition_outcome",
          outcome,
          seatNumber: metadata.seatNumber ?? null,
          primaryDate: readStoredCalendarDate(metadata.primaryDate),
          voteCount: metadata.voteCount ?? null,
          reversed:
            metadata.source === "discrepancy_undo"
              ? (true as const)
              : undefined,
          change:
            row.action === "PETITION_CORRECTED"
              ? "corrected"
              : row.action === "PETITION_REOPENED"
                ? "reopened"
                : undefined,
        });
        break;
      }
      default:
        break;
    }
  }

  return events;
}

export type LoadHistoryParams = {
  isAdmin: boolean;
  limit: number;
  /** The committee's memberships for the term (every status); the loader indexes them. */
  memberships: readonly HistoryMembershipRow[];
  committeeListId: number;
};

const ADMIN_HISTORY_ACTIONS: AuditAction[] = [...MEMBERSHIP_HISTORY_ACTIONS];
/** A non-Admin's query skips petition rows: they never become that reader's events. */
const NON_ADMIN_HISTORY_ACTIONS: AuditAction[] = ADMIN_HISTORY_ACTIONS.filter(
  (action) => !action.startsWith("PETITION_"),
);

async function loadMeetings(
  rows: readonly HistoryAuditRow[],
): Promise<HistoryMeetingRow[]> {
  const meetingIds = new Set<string>();
  for (const row of rows) {
    const after = afterValueSchema.parse(row.afterValue ?? {});
    const metadata = auditMetadataSchema.parse(row.metadata ?? {});
    const id = after.meetingRecordId ?? metadata.meetingRecordId;
    if (id) meetingIds.add(id);
  }
  if (meetingIds.size === 0) return [];
  return prisma.meetingRecord.findMany({
    where: { id: { in: [...meetingIds] } },
    select: { id: true, meetingDate: true, meetingType: true, notes: true },
  });
}

/**
 * Loads the newest `limit` history events for the given memberships (one
 * committee + term).
 *
 * Audit rows and events are not one-to-one (accept pairs collapse, Admin
 * petition wins fold into their outcome, non-Admins get no petition rows), so
 * rows are read in batches of `limit + 1`, newest first with an `id` tiebreak,
 * until more than `limit` events exist or the rows run out. `hasMore` counts
 * events, never rows.
 */
export async function loadMembershipHistory(
  params: LoadHistoryParams,
): Promise<{ events: HistoryEvent[]; hasMore: boolean }> {
  const { isAdmin, limit, memberships, committeeListId } = params;
  if (memberships.length === 0) return { events: [], hasMore: false };
  const reopenedResults = isAdmin
    ? undefined
    : await findReopenedResults(prisma, committeeListId);

  const membershipsById = new Map(memberships.map((m) => [m.id, m]));
  const membershipsByVoterRecordId = new Map(
    memberships.map((m) => [m.voterRecordId, m]),
  );
  const batchSize = limit + 1;
  const events: HistoryEvent[] = [];
  const resignationsSeen = new Set<string>();
  let cursorId: string | undefined;

  for (;;) {
    const rows = await prisma.auditLog.findMany({
      where: {
        entityType: MEMBERSHIP_ENTITY_TYPE,
        entityId: { in: [...membershipsById.keys()] },
        action: {
          in: isAdmin ? ADMIN_HISTORY_ACTIONS : NON_ADMIN_HISTORY_ACTIONS,
        },
      },
      orderBy: [{ timestamp: "desc" }, { id: "desc" }],
      take: batchSize,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      select: {
        id: true,
        action: true,
        entityId: true,
        timestamp: true,
        userRole: true,
        beforeValue: true,
        afterValue: true,
        metadata: true,
        user: { select: { name: true } },
      },
    });

    const meetings = await loadMeetings(rows);
    events.push(
      ...buildHistoryEvents(rows, {
        isAdmin,
        membershipsById,
        membershipsByVoterRecordId,
        meetingsById: new Map(meetings.map((m) => [m.id, m])),
        resignationsSeen,
        reopenedResults,
      }),
    );

    const lastRow = rows.at(-1);
    if (events.length > limit || rows.length < batchSize || !lastRow) break;
    cursorId = lastRow.id;
  }

  return { events: events.slice(0, limit), hasMore: events.length > limit };
}
