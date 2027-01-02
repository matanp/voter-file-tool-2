/**
 * SRS 2.6 — Petition-outcome read model for the Admin-only `petitionContext` of
 * `GET /api/committee/[committeeListId]/detail`.
 *
 * A petition outcome is a CommitteeMembership with `membershipType =
 * PETITIONED`; its `status` is the outcome (ACTIVE won, PETITIONED_LOST,
 * PETITIONED_TIE). A winner also has a `petitionSeatNumber`; without one, an
 * ACTIVE row is a member added as Petitioned, not a recorded result.
 */

import type { MembershipStatus, Prisma } from "@prisma/client";
import { calendarDateFromDb } from "@voter-file-tool/shared-validators";
import type { PetitionOutcomeContext } from "~/lib/validations/committee";
import { VOTER_NAME_SELECT } from "~/lib/personName";

export function petitionOutcomeWhere(filters: {
  termId: string;
  committeeListId: number;
}): Prisma.CommitteeMembershipWhereInput {
  return {
    membershipType: "PETITIONED",
    OR: [
      { petitionSeatNumber: { not: null } },
      { status: { in: ["PETITIONED_LOST", "PETITIONED_TIE"] } },
    ],
    termId: filters.termId,
    committeeListId: filters.committeeListId,
  };
}

/** Candidate name projection. */
export const PETITION_OUTCOME_VOTER_SELECT = {
  select: VOTER_NAME_SELECT,
} satisfies Prisma.VoterRecordDefaultArgs;

/** Seat order, then most recent primary first. */
export const PETITION_OUTCOME_ORDER = [
  { petitionSeatNumber: "asc" },
  { petitionPrimaryDate: "desc" },
] satisfies Prisma.CommitteeMembershipOrderByWithRelationInput[];

export type PetitionOutcomeRow = {
  id: string;
  voterRecordId: string;
  voterRecord: {
    VRCNUM: string;
    firstName: string | null;
    middleInitial: string | null;
    lastName: string | null;
    suffixName: string | null;
  } | null;
  seatNumber: number | null;
  petitionSeatNumber: number | null;
  status: MembershipStatus;
  petitionPrimaryDate: Date | null;
  petitionVoteCount: number | null;
};

/**
 * One candidate's outcome. `status` is the outcome at recording time (ACTIVE,
 * PETITIONED_LOST, PETITIONED_TIE) unless the member has since left, in which
 * case it is the current status (e.g. RESIGNED).
 */
export function toPetitionOutcomeContext(
  m: PetitionOutcomeRow,
): PetitionOutcomeContext {
  return {
    id: m.id,
    voterRecordId: m.voterRecordId,
    voter: m.voterRecord
      ? {
          VRCNUM: m.voterRecord.VRCNUM,
          firstName: m.voterRecord.firstName,
          middleInitial: m.voterRecord.middleInitial,
          lastName: m.voterRecord.lastName,
          suffixName: m.voterRecord.suffixName,
        }
      : null,
    seatNumber: m.seatNumber,
    petitionSeatNumber: m.petitionSeatNumber,
    status: m.status,
    petitionPrimaryDate: m.petitionPrimaryDate
      ? calendarDateFromDb(m.petitionPrimaryDate)
      : null,
    petitionVoteCount: m.petitionVoteCount,
  };
}
