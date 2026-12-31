import { legDistrictLabel } from "@voter-file-tool/shared-validators";
import { PrivilegeLevel } from "@prisma/client";

export type SerializedInviteJurisdiction = {
  id: string;
  cityTown: string;
  legDistrict: number | null;
  termId: string;
  term: { label: string };
};

/** Formats a jurisdiction scope for invite UI display. */
export function jurisdictionLabel(
  cityTown: string,
  legDistrict: number | null,
): string {
  if (legDistrict === null) return `${cityTown} (all districts)`;
  return [cityTown, legDistrictLabel(legDistrict)].filter(Boolean).join(" — ");
}

const PRIVILEGE_LABELS: Record<PrivilegeLevel, string> = {
  [PrivilegeLevel.Developer]: "Developer",
  [PrivilegeLevel.Admin]: "Admin",
  [PrivilegeLevel.Leader]: "Leader",
  [PrivilegeLevel.RequestAccess]: "Request Access",
  [PrivilegeLevel.ReadAccess]: "Read Access",
};

/**
 * The user-facing name of a privilege level. Privileges render as neutral tags
 * (`<StatusBadge tone="neutral">`): a privilege is not a status.
 */
export function privilegeLabel(level: PrivilegeLevel): string {
  return PRIVILEGE_LABELS[level];
}
