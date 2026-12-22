import {
  committeeMatchesJurisdictions,
  type Jurisdiction,
} from "~/app/api/lib/committeeValidation";

export type LeaderCoverageState = "hasLeader" | "leaderInvited" | "noLeader";

/** One town and legislative district with committees in the term. */
export type CoverageArea = { cityTown: string; legDistrict: number };

export type LeaderAssignment = Jurisdiction & {
  user: { id: string; name: string | null; email: string };
};

export type AreaCoverage = CoverageArea & {
  state: LeaderCoverageState;
  /** Display names, sorted; a Leader with no name is listed by email. */
  leaders: string[];
  /** Can also be true when `state` is "hasLeader". */
  hasOpenInvite: boolean;
};

/** Body of GET /api/admin/leader-coverage. */
export type LeaderCoverageResponse = {
  termId: string;
  areas: AreaCoverage[];
};

function coverageState(
  leaderCount: number,
  hasOpenInvite: boolean,
): LeaderCoverageState {
  if (leaderCount > 0) return "hasLeader";
  return hasOpenInvite ? "leaderInvited" : "noLeader";
}

/**
 * `assignments` must be held by current Leaders, `invited` must come from open Leader invites, and
 * both must belong to the areas' term: none of that is checked here.
 */
export function buildLeaderCoverage(
  areas: CoverageArea[],
  assignments: LeaderAssignment[],
  invited: Jurisdiction[],
): AreaCoverage[] {
  return areas.map(({ cityTown, legDistrict }) => {
    // Keyed by user, because one Leader can hold both the town and the district.
    const leadersById = new Map<string, string>();
    for (const assignment of assignments) {
      if (committeeMatchesJurisdictions(cityTown, legDistrict, [assignment])) {
        const { id, name, email } = assignment.user;
        leadersById.set(id, name?.trim() ? name.trim() : email);
      }
    }
    const leaders = [...leadersById.values()].sort((a, b) =>
      a.localeCompare(b),
    );
    const hasOpenInvite = committeeMatchesJurisdictions(
      cityTown,
      legDistrict,
      invited,
    );
    return {
      cityTown,
      legDistrict,
      state: coverageState(leaders.length, hasOpenInvite),
      leaders,
      hasOpenInvite,
    };
  });
}
