import { hasPrivilegeFor } from "~/lib/utils";
import { PrivilegeLevel, type CommitteeList } from "@prisma/client";
import prisma from "~/lib/prisma";
import {
  getActiveTermId,
  getUserJurisdictions,
  buildJurisdictionWhere,
  type Jurisdiction,
} from "~/app/api/lib/committeeValidation";

/**
 * Only the fields the client form needs. Full rows carry `ltedWeight`
 * (a Prisma Decimal), which can't cross the server → client boundary.
 */
export type ScopedReportCommitteeList = Pick<
  CommitteeList,
  "cityTown" | "legDistrict"
>;

/** One of a Leader's own committee assignments; `legDistrict: null` is town-wide. */
export type LeaderAssignment = Jurisdiction;

export interface ScopedReportFormData {
  /** The user's actual privilege. */
  privilegeLevel: PrivilegeLevel;
  /** Each City/Town and LD the user can report on, once. */
  committeeLists: ScopedReportCommitteeList[];
  /**
   * The actual Leader's assignments for the active term, sorted for display.
   * Empty for every other privilege. Leaders pick their report jurisdiction
   * from this list, not from `committeeLists`.
   */
  leaderAssignments: LeaderAssignment[];
}

function toSortedAssignments(
  jurisdictions: Jurisdiction[],
): LeaderAssignment[] {
  return jurisdictions
    .map(({ cityTown, legDistrict }) => ({ cityTown, legDistrict }))
    .sort(
      (a, b) =>
        a.cityTown.localeCompare(b.cityTown) ||
        (a.legDistrict ?? -1) - (b.legDistrict ?? -1),
    );
}

/**
 * The scoped report form's choices for one user, by their actual privilege:
 * every active-term committee for an Admin, only their own for a Leader, and
 * nothing for anyone below.
 */
export async function loadScopedReportFormData(user: {
  id: string;
  privilegeLevel: PrivilegeLevel;
}): Promise<ScopedReportFormData> {
  const { id, privilegeLevel } = user;
  const nothing: ScopedReportFormData = {
    privilegeLevel,
    committeeLists: [],
    leaderAssignments: [],
  };
  if (!hasPrivilegeFor(privilegeLevel, PrivilegeLevel.Leader)) return nothing;

  const termId = await getActiveTermId();
  let jurisdictions: Jurisdiction[] | null = null;
  if (privilegeLevel === PrivilegeLevel.Leader) {
    jurisdictions = await getUserJurisdictions(id, termId, privilegeLevel);
    if (!Array.isArray(jurisdictions) || jurisdictions.length === 0) {
      return nothing;
    }
  }

  const committeeLists = await prisma.committeeList.findMany({
    where: {
      termId,
      ...(jurisdictions ? buildJurisdictionWhere(jurisdictions) : {}),
    },
    select: { cityTown: true, legDistrict: true },
    distinct: ["cityTown", "legDistrict"],
  });

  return {
    privilegeLevel,
    committeeLists,
    leaderAssignments: jurisdictions ? toSortedAssignments(jurisdictions) : [],
  };
}
