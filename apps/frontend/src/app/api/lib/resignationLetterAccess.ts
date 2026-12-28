/**
 * Who may open a Resignation Letter (ticket 08 decision 4). Uses the
 * session's *actual* privilege (skills/auth-check-patterns).
 *
 * - Admins (and Developers): always.
 * - Everyone else who can read the committee: only while the letter belongs
 *   to a pending resignation Exit Report. Once the resignation is recorded the
 *   letter is Admin-only: it holds the member's signature and details.
 */
import {
  ExitReportKind,
  PrivilegeLevel,
  type MembershipStatus,
} from "@prisma/client";
import { canAccessCommittee } from "~/app/api/lib/committeeRead";
import { ACTIVE_MEMBERSHIP_STATUS } from "~/app/api/lib/committeeValidation";
import { hasPrivilegeFor } from "~/lib/utils";

export async function letterViewAccess(params: {
  viewer: { userId: string; privilegeLevel: PrivilegeLevel };
  membership: {
    status: MembershipStatus;
    exitReportedKind: ExitReportKind | null;
    termId: string;
    committeeList: { cityTown: string; legDistrict: number };
  };
}): Promise<boolean> {
  const { viewer, membership } = params;
  if (hasPrivilegeFor(viewer.privilegeLevel, PrivilegeLevel.Admin)) return true;
  const pending =
    membership.status === ACTIVE_MEMBERSHIP_STATUS &&
    membership.exitReportedKind === ExitReportKind.RESIGNATION;
  if (!pending) return false;
  return canAccessCommittee({
    userId: viewer.userId,
    privilegeLevel: viewer.privilegeLevel,
    termId: membership.termId,
    committee: membership.committeeList,
  });
}
