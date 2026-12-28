/**
 * Reading pending Exit Reports: a Leader's report lives on the outgoing
 * member's ACTIVE row while `exitReportedAt` is set. Shared by the committee
 * detail endpoint (one committee) and the Admin queue at
 * `/committees/requests` (every committee).
 */

import { MembershipStatus, type Prisma } from "@prisma/client";
import { calendarDateFromDb } from "@voter-file-tool/shared-validators";
import prisma from "~/lib/prisma";
import {
  ACTIVE_MEMBERSHIP_STATUS,
  PENDING_MEMBERSHIP_STATUS,
} from "~/app/api/lib/committeeValidation";
import type { PendingExitReport } from "~/lib/validations/committee";
import { VOTER_NAME_SELECT } from "~/lib/personName";
import { letterSummaryOf } from "~/lib/resignationLetter";
import { reportedExit } from "~/app/api/lib/membershipExit";

/** A membership row carrying a pending Exit Report, in any term. */
const exitReportOnRow = {
  status: ACTIVE_MEMBERSHIP_STATUS,
  exitReportedAt: { not: null },
} satisfies Prisma.CommitteeMembershipWhereInput;

/** Where-clause for pending Exit Reports in a term. */
export function pendingExitReportWhere(
  termId: string,
): Prisma.CommitteeMembershipWhereInput {
  return { termId, ...exitReportOnRow };
}

/**
 * Where-clause for everything pending in a term: SUBMITTED memberships
 * awaiting a decision, plus ACTIVE rows carrying a standalone Exit Report. A
 * replacement is one item, counted by its candidate: its paired report
 * (`replacementMembershipId` set) isn't counted again. This is what every
 * "N pending" count shows.
 */
export function pendingItemsWhere(
  termId: string,
): Prisma.CommitteeMembershipWhereInput {
  return {
    termId,
    OR: [
      { status: PENDING_MEMBERSHIP_STATUS },
      { ...exitReportOnRow, replacementMembershipId: null },
    ],
  };
}

/** How many items are pending in a term (`pendingItemsWhere`). */
export function countPendingItems(termId: string): Promise<number> {
  return prisma.committeeMembership.count({ where: pendingItemsWhere(termId) });
}

export const PENDING_EXIT_REPORT_INCLUDE = {
  voterRecord: {
    select: VOTER_NAME_SELECT,
  },
  exitReportedBy: { select: { id: true, name: true } },
  // A replacement's candidate (ticket 09).
  replacementMembership: {
    select: {
      id: true,
      status: true,
      voterRecord: {
        select: VOTER_NAME_SELECT,
      },
    },
  },
} satisfies Prisma.CommitteeMembershipInclude;

export type PendingExitReportRow = Prisma.CommitteeMembershipGetPayload<{
  include: typeof PENDING_EXIT_REPORT_INCLUDE;
}>;

/**
 * Maps a pending-report row for the caller. The reporter, reason, notes and
 * resignation details are Admin-only. Returns null for a row whose report
 * fields aren't set together (the CHECK constraint prevents it).
 */
export function toPendingExitReport(
  m: PendingExitReportRow,
  viewer: { userId: string; isAdmin: boolean },
): PendingExitReport | null {
  if (!m.exitReportedAt || !m.exitReportedKind) return null;
  // Every write out of SUBMITTED unpairs the row
  // (`writeMembershipLeavingSubmitted`); the status check keeps a write that
  // bypassed it (raw SQL, a script) from showing as a replacement.
  const candidate =
    m.replacementMembership?.status === MembershipStatus.SUBMITTED
      ? m.replacementMembership
      : null;
  return {
    membershipId: m.id,
    voterRecordId: m.voterRecord.VRCNUM,
    firstName: m.voterRecord.firstName ?? "",
    middleInitial: m.voterRecord.middleInitial,
    lastName: m.voterRecord.lastName ?? "",
    suffixName: m.voterRecord.suffixName,
    seatNumber: m.seatNumber,
    kind: m.exitReportedKind,
    reportedAt: m.exitReportedAt.toISOString(),
    isOwnReport: m.exitReportedById === viewer.userId,
    complete: reportedExit(m).kind === "ok",
    // Everyone who sees a pending report may open its letter (ticket 08 decision 4).
    letter: letterSummaryOf(m),
    replacement: candidate
      ? {
          membershipId: candidate.id,
          voterRecordId: candidate.voterRecord.VRCNUM,
          firstName: candidate.voterRecord.firstName ?? "",
          middleInitial: candidate.voterRecord.middleInitial,
          lastName: candidate.voterRecord.lastName ?? "",
          suffixName: candidate.voterRecord.suffixName,
        }
      : null,
    ...(viewer.isAdmin
      ? {
          reportedBy: m.exitReportedBy
            ? { id: m.exitReportedBy.id, name: m.exitReportedBy.name }
            : undefined,
          removalReason: m.removalReason,
          removalNotes: m.removalNotes,
          resignationDateReceived: m.resignationDateReceived
            ? calendarDateFromDb(m.resignationDateReceived)
            : null,
          resignationMethod: m.resignationMethod,
        }
      : {}),
  };
}
