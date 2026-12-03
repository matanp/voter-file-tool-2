import { getServerSession } from "~/lib/serverSession";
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
 * (a Prisma Decimal), which can't cross the Server → Client boundary.
 */
export type ScopedReportCommitteeList = Pick<
  CommitteeList,
  "cityTown" | "legDistrict"
>;

/** One of a Leader's own committee assignments; `legDistrict: null` is town-wide. */
export type LeaderAssignment = Jurisdiction;

const committeeListSelect = { cityTown: true, legDistrict: true } as const;

export interface ScopedReportPageData {
  privilegeLevel: PrivilegeLevel;
  canAccessPage: boolean;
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

export interface LoadScopedReportPageOptions {
  /**
   * Minimum actual privilege for the page. Defaults to Leader; never lower.
   * Set explicitly per page (e.g. Admin for Petition Outcomes) rather than
   * derived from the UI registry's display-only `minPrivilege`.
   */
  minPagePrivilege?: typeof PrivilegeLevel.Leader | typeof PrivilegeLevel.Admin;
}

/** Load auth, gate, and jurisdiction-scoped committee lists for scoped report pages. */
export async function loadScopedReportPageData(
  options: LoadScopedReportPageOptions = {},
): Promise<ScopedReportPageData> {
  const permissions = await getServerSession();

  const privilegeLevel =
    permissions?.user?.privilegeLevel ?? PrivilegeLevel.ReadAccess;

  const canAccessPage = hasPrivilegeFor(
    privilegeLevel,
    options.minPagePrivilege ?? PrivilegeLevel.Leader,
  );

  if (!canAccessPage) {
    return {
      privilegeLevel,
      canAccessPage: false,
      committeeLists: [],
      leaderAssignments: [],
    };
  }

  const activeTermId = await getActiveTermId();

  if (privilegeLevel === PrivilegeLevel.Leader) {
    const userId = permissions?.user?.id;
    if (userId == null) {
      return {
        privilegeLevel,
        canAccessPage: true,
        committeeLists: [],
        leaderAssignments: [],
      };
    }

    const jurisdictions = await getUserJurisdictions(
      userId,
      activeTermId,
      privilegeLevel,
    );

    if (!Array.isArray(jurisdictions) || jurisdictions.length === 0) {
      return {
        privilegeLevel,
        canAccessPage: true,
        committeeLists: [],
        leaderAssignments: [],
      };
    }

    const committeeLists = await prisma.committeeList.findMany({
      where: {
        termId: activeTermId,
        ...buildJurisdictionWhere(jurisdictions),
      },
      select: committeeListSelect,
    });

    return {
      privilegeLevel,
      canAccessPage: true,
      committeeLists,
      leaderAssignments: toSortedAssignments(jurisdictions),
    };
  }

  const committeeLists = await prisma.committeeList.findMany({
    where: { termId: activeTermId },
    select: committeeListSelect,
  });

  return {
    privilegeLevel,
    canAccessPage: true,
    committeeLists,
    leaderAssignments: [],
  };
}
