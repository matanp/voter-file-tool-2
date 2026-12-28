/**
 * One committee's detail read model: identity, grid rollup, seat rows, the
 * designation-weight summary, pending submissions and Exit Reports, Admin-only
 * petition context, and recent membership history.
 *
 * Shared by `GET /api/committee/[committeeListId]/detail` and the /committees
 * page, which streams the first committee's detail with the page. Scope and
 * contact rules live here so both apply the same ones.
 *
 * Scope (SRS 3.1): an unknown id or a committee outside the term is
 * `not_found`; one outside a Leader's jurisdictions is `forbidden`.
 *
 * PII: contact (email/phone, including `submissionMetadata` contact), free
 * text notes, eligibility warnings, submitter identity and audit actor names
 * are Admin-only. Contact follows `canSeeMemberContact`; the rest is a separate
 * Admin check, so widening the contact policy exposes nothing else.
 * `privilegeLevel` must be the session's actual privilege, never client state.
 */

import { PrivilegeLevel } from "@prisma/client";
import { findCommitteeAssemblyDistrict } from "@voter-file-tool/shared-prisma";
import { z } from "zod";
import { calendarDateFromDb } from "@voter-file-tool/shared-validators";
import prisma from "~/lib/prisma";
import {
  PENDING_MEMBERSHIP_STATUS,
  getGovernanceConfig,
} from "~/app/api/lib/committeeValidation";
import {
  activeCommitteeInclude,
  canAccessCommittee,
  canSeeMemberContact,
} from "~/app/api/lib/committeeRead";
import { buildSeatRosterRows } from "~/app/api/committee/roster/buildSeatRosterRows";
import {
  PETITION_OUTCOME_ORDER,
  PETITION_OUTCOME_VOTER_SELECT,
  petitionOutcomeWhere,
  toPetitionOutcomeContext,
} from "~/app/api/lib/petitionOutcomes";
import {
  PENDING_EXIT_REPORT_INCLUDE,
  pendingExitReportWhere,
  toPendingExitReport,
} from "~/app/api/lib/pendingExitReports";
import {
  loadMembershipHistory,
  type HistoryMembershipRow,
} from "~/app/api/lib/membershipHistory";
import { computeDesignationWeightFromData } from "~/lib/designationWeight";
import { hasPrivilegeFor } from "~/lib/utils";
import {
  COMMITTEE_DETAIL_HISTORY_LIMIT,
  type CommitteeDetailResponse,
  type PendingMembership,
} from "~/lib/validations/committee";
import { VOTER_NAME_SELECT } from "~/lib/personName";

/** The parts of `submissionMetadata` the pending lists (here, Meetings and the requests page) read. */
export const pendingSubmissionMetadataSchema = z
  .object({
    requestNotes: z.string().optional().catch(undefined),
    email: z.string().optional().catch(undefined),
    phone: z.string().optional().catch(undefined),
    eligibilityWarnings: z.array(z.unknown()).optional().catch(undefined),
  })
  .catch({});

function serializeDecimal(value: { toString(): string } | null): string | null {
  return value == null ? null : value.toString();
}

export type CommitteeDetailResult =
  | { status: "ok"; detail: CommitteeDetailResponse }
  | { status: "not_found" }
  | { status: "forbidden" };

/** Throws a "Data integrity error" when two active memberships claim one seat. */
export async function loadCommitteeDetail({
  committeeListId,
  userId,
  privilegeLevel,
  termId,
}: {
  committeeListId: number;
  userId: string;
  privilegeLevel: PrivilegeLevel;
  /** The active term. */
  termId: string;
}): Promise<CommitteeDetailResult> {
  const isAdmin = hasPrivilegeFor(privilegeLevel, PrivilegeLevel.Admin);
  const includeContact = canSeeMemberContact(privilegeLevel);

  const committee = await prisma.committeeList.findUnique({
    where: { id: committeeListId },
    include: { ...activeCommitteeInclude(termId), term: true },
  });

  // Plan §3.10 — the workspace is fixed to the active term; a committee from
  // another term is not addressable here.
  if (!committee || committee.termId !== termId) {
    return { status: "not_found" };
  }

  // SRS 3.1 — Leader may only read committees in their jurisdictions.
  const allowed = await canAccessCommittee({
    userId,
    privilegeLevel,
    termId,
    committee,
  });
  if (!allowed) {
    return { status: "forbidden" };
  }

  const [
    config,
    assemblyDistrict,
    pendingMemberships,
    exitReportedMemberships,
    allMemberships,
    petitionRows,
  ] = await Promise.all([
    getGovernanceConfig(),
    // A fact about the committee, so it's returned whether or not the AD
    // check is on; the drawer's eligible-only filter needs both.
    findCommitteeAssemblyDistrict(prisma, committee),
    prisma.committeeMembership.findMany({
      where: {
        committeeListId,
        termId,
        status: PENDING_MEMBERSHIP_STATUS,
      },
      orderBy: { submittedAt: "asc" },
      include: {
        voterRecord: {
          select: {
            VRCNUM: true,
            firstName: true,
            middleInitial: true,
            lastName: true,
            suffixName: true,
            email: true,
            telephone: true,
          },
        },
        submittedBy: { select: { id: true, name: true } },
      },
    }),
    // Pending Exit Reports live on the outgoing member's ACTIVE row.
    prisma.committeeMembership.findMany({
      where: { committeeListId, ...pendingExitReportWhere(termId) },
      orderBy: { exitReportedAt: "asc" },
      include: PENDING_EXIT_REPORT_INCLUDE,
    }),
    // Every membership row for the committee + term, any status: the
    // history's audit rows key on these ids, and replacement targets /
    // incoming members resolve their names here.
    prisma.committeeMembership.findMany({
      where: { committeeListId, termId },
      select: {
        id: true,
        voterRecordId: true,
        seatNumber: true,
        petitionPrimaryDate: true,
        petitionSeatNumber: true,
        submissionMetadata: true,
        status: true,
        resignationLetterKey: true,
        resignationLetterContentType: true,
        resignationLetterFileName: true,
        voterRecord: {
          select: VOTER_NAME_SELECT,
        },
      },
    }),
    isAdmin
      ? prisma.committeeMembership.findMany({
          where: petitionOutcomeWhere({
            committeeListId,
            termId,
          }),
          include: { voterRecord: PETITION_OUTCOME_VOTER_SELECT },
          orderBy: PETITION_OUTCOME_ORDER,
        })
      : Promise.resolve(undefined),
  ]);

  // Built before the rollup so its pending count matches what the tab lists.
  const pendingExitReports = exitReportedMemberships.flatMap((m) => {
    const report = toPendingExitReport(m, {
      userId,
      isAdmin,
    });
    return report ? [report] : [];
  });
  // A replacement's outgoing half, by candidate (ticket 09).
  const exitReportByCandidateId = new Map(
    pendingExitReports.flatMap((r) =>
      r.replacement ? [[r.replacement.membershipId, r] as const] : [],
    ),
  );

  const rollupOptions = {
    termId,
    maxSeatsPerLted: config.maxSeatsPerLted,
  };
  const { rows, edRollups } = buildSeatRosterRows(
    [
      {
        ...committee,
        // A replacement counts once, by its candidate (`pendingItemsWhere`).
        pendingCount:
          pendingMemberships.length +
          pendingExitReports.filter((r) => !r.replacement).length,
      },
    ],
    { ...rollupOptions, includeContact },
  );
  const rollup = edRollups[0];
  if (rollup === undefined) {
    throw new Error("buildSeatRosterRows returned no rollup for the committee");
  }

  const memberships: HistoryMembershipRow[] = allMemberships;

  const pending: PendingMembership[] = pendingMemberships.map((m) => {
    const meta = pendingSubmissionMetadataSchema.parse(
      m.submissionMetadata ?? {},
    );
    const outgoing = exitReportByCandidateId.get(m.id) ?? null;
    return {
      membershipId: m.id,
      voterRecordId: m.voterRecord.VRCNUM,
      firstName: m.voterRecord.firstName ?? "",
      middleInitial: m.voterRecord.middleInitial,
      lastName: m.voterRecord.lastName ?? "",
      suffixName: m.voterRecord.suffixName,
      submittedAt: m.submittedAt.toISOString(),
      isOwnSubmission: m.submittedById === userId,
      replacementFor: outgoing
        ? {
            voterRecordId: outgoing.voterRecordId,
            firstName: outgoing.firstName,
            middleInitial: outgoing.middleInitial,
            lastName: outgoing.lastName,
            suffixName: outgoing.suffixName,
          }
        : null,
      replacementExitReport: outgoing,
      ...(isAdmin
        ? {
            submittedBy: m.submittedBy
              ? { id: m.submittedBy.id, name: m.submittedBy.name }
              : undefined,
            requestNotes: meta.requestNotes,
            eligibilityWarnings: meta.eligibilityWarnings,
          }
        : {}),
      ...(includeContact
        ? {
            contact: {
              email: meta.email ?? m.voterRecord.email,
              phone: meta.phone ?? m.voterRecord.telephone,
            },
          }
        : {}),
    };
  });

  const history = await loadMembershipHistory({
    isAdmin,
    limit: COMMITTEE_DETAIL_HISTORY_LIMIT,
    memberships,
  });

  const detail: CommitteeDetailResponse = {
    committee: {
      committeeListId: committee.id,
      cityTown: committee.cityTown,
      legDistrict: committee.legDistrict,
      electionDistrict: committee.electionDistrict,
      termId: committee.termId,
      ltedWeight: serializeDecimal(committee.ltedWeight),
      assemblyDistrict,
    },
    term: {
      id: committee.term.id,
      label: committee.term.label,
      startDate: calendarDateFromDb(committee.term.startDate),
      endDate: calendarDateFromDb(committee.term.endDate),
    },
    maxSeatsPerLted: config.maxSeatsPerLted,
    requireAssemblyDistrictMatch: config.requireAssemblyDistrictMatch,
    rollup,
    rows,
    designationWeightSummary: computeDesignationWeightFromData({
      committeeListId: committee.id,
      termId,
      seats: committee.seats,
      activeMemberships: committee.memberships,
    }),
    pending,
    pendingExitReports,
    ...(petitionRows !== undefined
      ? { petitionContext: petitionRows.map(toPetitionOutcomeContext) }
      : {}),
    history,
  };

  return { status: "ok", detail };
}
