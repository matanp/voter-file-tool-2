import { PrivilegeLevel, type ReportType } from "@prisma/client";
import { SCOPE_REPORT_REGISTRY } from "@voter-file-tool/shared-validators";
import {
  SCOPE_REPORT_UI,
  SCOPE_REPORT_UI_ORDER,
} from "~/components/reports/scopeReportUiRegistry";

export interface NewReportLink {
  title: string;
  description: string;
  href: string;
  /** Display only; each page enforces its own access. */
  minPrivilege: PrivilegeLevel;
  /** Full-page forms that 08's drawer won't host; listed in their own group. */
  fullPage?: boolean;
}

/** Every report a user can start from /reports, in menu order. */
export const NEW_REPORT_LINKS: readonly NewReportLink[] = [
  ...SCOPE_REPORT_UI_ORDER.map((type) => {
    const ui = SCOPE_REPORT_UI[type];
    return {
      title: ui.gridTitle,
      description: ui.gridDescription,
      href: ui.href,
      minPrivilege: ui.minPrivilege,
    };
  }),
  {
    title: "Designated Petition",
    description: "Designated petition forms (PDF)",
    href: "/petitions",
    // Petition generation is Admin-only (leader-petition-visibility/01).
    minPrivilege: PrivilegeLevel.Admin,
    fullPage: true,
  },
  {
    title: "Voter List",
    description: "Export the results of a voter search",
    href: "/voter-list-reports",
    minPrivilege: PrivilegeLevel.Admin,
    fullPage: true,
  },
  {
    title: "Committee Report (Advanced)",
    description: "Legacy committee report with field and column choices",
    href: "/committee-reports",
    minPrivilege: PrivilegeLevel.Admin,
    fullPage: true,
  },
];

/**
 * Where to start a report of this type again. A report doesn't store the
 * options it was made with, so "Try again" opens the form, not a re-run.
 */
const FORM_HREF: Partial<Record<ReportType, string>> = {
  ...Object.fromEntries(
    SCOPE_REPORT_UI_ORDER.map((type) => [
      SCOPE_REPORT_REGISTRY[type].prismaReportType,
      SCOPE_REPORT_UI[type].href,
    ]),
  ),
  DesignatedPetition: "/petitions",
  VoterList: "/voter-list-reports",
  VoterImport: "/admin/voter-import",
};

export function reportFormHref(type: ReportType): string | null {
  return FORM_HREF[type] ?? null;
}
