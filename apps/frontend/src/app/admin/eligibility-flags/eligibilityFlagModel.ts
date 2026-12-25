import type {
  EligibilityFlagReason,
  EligibilityFlagStatus,
} from "@prisma/client";

import type { StatusTone } from "~/components/ui/status-badge";
import {
  committeeLabel,
  hasLegDistrict,
} from "~/lib/committees/committeeRef";
import { FLAG_REMOVAL_REASONS } from "~/lib/eligibilityFlagRemoval";
import { REMOVAL_REASON_LABELS } from "~/lib/removalReasonLabels";
import { formatTownName } from "~/app/committees/workspace/gridModel";
import { personName } from "~/lib/personName";

export type EligibilityFlagListItem = {
  id: string;
  reason: EligibilityFlagReason;
  status: EligibilityFlagStatus;
  /** Reason-specific JSON; see summarizeEligibilityFlag for the shapes. */
  details?: unknown;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: { id: string; name: string | null; email: string } | null;
  membership: {
    id: string;
    status: string;
    seatNumber: number | null;
    voterRecordId: string;
    committeeListId: number;
    voterRecord: {
      VRCNUM: string;
      firstName: string | null;
      middleInitial: string | null;
      lastName: string | null;
      suffixName: string | null;
      party: string | null;
      stateAssmblyDistrict: string | null;
    } | null;
    committeeList: {
      cityTown: string;
      legDistrict: number;
      electionDistrict: number;
    };
  };
};

export type FlaggedCommittee = {
  committeeListId: number;
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
  /** Flags matching the filters, including ones not loaded yet. */
  count: number;
};

/** `GET /api/admin/eligibility-flags`; the route documents each count. */
export type EligibilityFlagsResponse = {
  flags: EligibilityFlagListItem[];
  total: number;
  missingCommitteeDistrictCount: number;
  statusCounts: Record<EligibilityFlagStatus, number>;
  committees: FlaggedCommittee[];
  areas: { cityTown: string; legDistrict: number }[];
};

export const REASON_LABELS: Record<EligibilityFlagReason, string> = {
  PARTY_MISMATCH: "Party mismatch",
  ASSEMBLY_DISTRICT_MISMATCH: "Assembly district mismatch",
  VOTER_NOT_FOUND: "Voter not found",
  POSSIBLY_INACTIVE: "Possibly inactive",
};

export const STATUS_BADGE: Record<
  EligibilityFlagStatus,
  { tone: StatusTone; label: string }
> = {
  PENDING: { tone: "warning", label: "Pending" },
  CONFIRMED: { tone: "danger", label: "Confirmed" },
  DISMISSED: { tone: "success", label: "Dismissed" },
  RESOLVED_BY_RESCAN: { tone: "neutral", label: "Auto-resolved" },
};

export function flagMemberName(flag: EligibilityFlagListItem): string {
  const { voterRecord, voterRecordId } = flag.membership;
  return voterRecord ? personName(voterRecord, voterRecordId) : voterRecordId;
}

/** "Rochester · LD 1 · ED 4" */
export function flagCommitteeLabel(flag: EligibilityFlagListItem): string {
  const { committeeListId, committeeList } = flag.membership;
  return committeeLabel({
    ...committeeList,
    committeeListId,
    cityTown: formatTownName(committeeList.cityTown),
  });
}

export type ReviewDecision = "confirm" | "dismiss";

/** What each decision will do to the member and the seat, for the review pane. */
export function decisionEffects(
  flag: EligibilityFlagListItem,
): Record<ReviewDecision, string> {
  const name = flagMemberName(flag);
  const committee = flagCommitteeLabel(flag);
  const seat = flag.membership.seatNumber;
  const recordedAs =
    REMOVAL_REASON_LABELS[FLAG_REMOVAL_REASONS[flag.reason]];
  return {
    confirm: `Removes ${name} from ${committee}. ${
      seat === null ? "They have no numbered seat" : `Seat ${seat} opens`
    }, and the removal is recorded as “${recordedAs}”.`,
    dismiss: `${name} stays on the committee${
      seat === null ? "" : ` in seat ${seat}`
    }. If the problem is still there at the next eligibility check, they are flagged again.`,
  };
}

/** The toast after a decision: what happened to the member and the seat. */
export function decisionResult(
  flag: EligibilityFlagListItem,
  decision: ReviewDecision,
): { title: string; description: string } {
  const name = flagMemberName(flag);
  const committee = flagCommitteeLabel(flag);
  const seat = flag.membership.seatNumber;
  if (decision === "dismiss") {
    return {
      title: "Flag dismissed",
      description: `${name} stays on ${committee}${
        seat === null ? "" : `, seat ${seat}`
      }.`,
    };
  }
  return {
    title: `${name} removed`,
    description:
      seat === null
        ? `No longer on ${committee}.`
        : `Seat ${seat} on ${committee} is open.`,
  };
}

export type CommitteeFlags = FlaggedCommittee & {
  flags: EligibilityFlagListItem[];
};
export type TownFlags = {
  town: string;
  count: number;
  committees: CommitteeFlags[];
};

/**
 * Loaded flags by town, then committee. Counts are the server's, so they are
 * right while only some of a committee's flags are loaded; committees with none
 * loaded yet are left out.
 */
export function groupFlags(
  flags: EligibilityFlagListItem[],
  committees: FlaggedCommittee[],
): TownFlags[] {
  const byCommittee = new Map<number, EligibilityFlagListItem[]>();
  for (const flag of flags) {
    const id = flag.membership.committeeListId;
    const rows = byCommittee.get(id);
    if (rows) rows.push(flag);
    else byCommittee.set(id, [flag]);
  }
  const towns = new Map<string, TownFlags>();
  for (const committee of committees) {
    const town = towns.get(committee.cityTown) ?? {
      town: committee.cityTown,
      count: 0,
      committees: [],
    };
    towns.set(committee.cityTown, town);
    town.count += committee.count;
    const rows = byCommittee.get(committee.committeeListId);
    if (rows) town.committees.push({ ...committee, flags: rows });
  }
  return [...towns.values()].filter((town) => town.committees.length > 0);
}

/** "LD 1 · ED 4", or "ED 4" for towns without legislative districts. */
export function districtLabel(
  committee: Pick<FlaggedCommittee, "legDistrict" | "electionDistrict">,
): string {
  return `${
    hasLegDistrict({ legDistrict: committee.legDistrict })
      ? `LD ${committee.legDistrict} · `
      : ""
  }ED ${committee.electionDistrict}`;
}

/** The flag to show after `reviewed` is decided: the next one still pending, else the previous. */
export function flagAfterReview(
  flags: EligibilityFlagListItem[],
  reviewed: EligibilityFlagListItem,
  decision: ReviewDecision,
): EligibilityFlagListItem | null {
  // A removal also closes the member's other pending flags, so skip those.
  const isOther = (flag: EligibilityFlagListItem) =>
    decision === "dismiss" || flag.membership.id !== reviewed.membership.id;
  const index = flags.findIndex((flag) => flag.id === reviewed.id);
  return (
    flags.slice(index + 1).find(isOther) ??
    flags.slice(0, Math.max(index, 0)).reverse().find(isOther) ??
    null
  );
}
