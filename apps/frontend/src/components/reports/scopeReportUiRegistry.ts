import { PrivilegeLevel } from "@prisma/client";
import type { ScopeReportType } from "@voter-file-tool/shared-validators";

export interface ScopeReportUiDefinition {
  /** The menu item and the drawer's title. */
  gridTitle: string;
  /** Under the title in the menu and the drawer. Leaders read it too. */
  gridDescription: string;
  /** Display/filter only — not used for page authorization. */
  minPrivilege: PrivilegeLevel;
  defaultNamePrefix: string;
}

export const SCOPE_REPORT_UI: Record<ScopeReportType, ScopeReportUiDefinition> =
  {
    committeeRoster: {
      gridTitle: "Committee Roster",
      gridDescription:
        "Current committee members, with the contact details you choose.",
      minPrivilege: PrivilegeLevel.Leader,
      defaultNamePrefix: "Committee Roster",
    },
    signInSheet: {
      gridTitle: "Sign-In Sheet",
      gridDescription:
        "Generate sign-in sheets for committee meetings with member names and signature lines.",
      minPrivilege: PrivilegeLevel.Leader,
      defaultNamePrefix: "Sign-In Sheet",
    },
    designationWeightSummary: {
      gridTitle: "Designation Weight Summary",
      gridDescription:
        "Committee-by-committee breakdown of seat weights, occupancy, and total designation weight.",
      minPrivilege: PrivilegeLevel.Leader,
      defaultNamePrefix: "Weight Summary",
    },
    vacancyReport: {
      gridTitle: "Vacancy Report",
      gridDescription: "Committee vacancies with optional filters",
      minPrivilege: PrivilegeLevel.Leader,
      defaultNamePrefix: "Vacancy Report",
    },
    changesReport: {
      gridTitle: "Changes Report",
      gridDescription: "Membership changes over a date range",
      minPrivilege: PrivilegeLevel.Leader,
      defaultNamePrefix: "Changes Report",
    },
    petitionOutcomesReport: {
      gridTitle: "Petition Outcomes",
      gridDescription: "Petition results by committee and seat",
      // Admin-only (leader-petition-visibility/01). The page gate is set
      // separately in petition-outcomes-reports/page.tsx; generateReport
      // enforces it server-side.
      minPrivilege: PrivilegeLevel.Admin,
      defaultNamePrefix: "Petition Outcomes",
    },
  };

export const SCOPE_REPORT_UI_ORDER: ScopeReportType[] = [
  "committeeRoster",
  "signInSheet",
  "designationWeightSummary",
  "vacancyReport",
  "changesReport",
  "petitionOutcomesReport",
];

/** What a Leader prints for a meeting, offered in the committees workspace. */
export const MEETING_MATERIALS: ScopeReportType[] = [
  "committeeRoster",
  "signInSheet",
  "designationWeightSummary",
];
