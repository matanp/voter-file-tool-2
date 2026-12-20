import { PrivilegeLevel, type ReportType } from "@prisma/client";
import {
  SCOPE_REPORT_REGISTRY,
  type ScopeReportType,
} from "@voter-file-tool/shared-validators";
import { SCOPE_REPORT_UI_ORDER } from "~/components/reports/scopeReportUiRegistry";

export interface FullPageReportLink {
  title: string;
  description: string;
  href: string;
  /** Display only; each page enforces its own access. */
  minPrivilege: PrivilegeLevel;
}

/** Reports with a form too big for the drawer, so each keeps its own page. */
export const FULL_PAGE_REPORT_LINKS: readonly FullPageReportLink[] = [
  {
    title: "Designated Petition",
    description: "Designated petition forms (PDF)",
    href: "/petitions",
    // Petition generation is Admin-only (leader-petition-visibility/01).
    minPrivilege: PrivilegeLevel.Admin,
  },
  {
    title: "Voter List",
    description: "Export the results of a voter search",
    href: "/voter-list-reports",
    minPrivilege: PrivilegeLevel.Admin,
  },
  {
    title: "Committee Report (Advanced)",
    description: "Legacy committee report with field and column choices",
    href: "/committee-reports",
    minPrivilege: PrivilegeLevel.Admin,
  },
];

/** Where a report's form is: the drawer, or a page of its own. */
export type ReportForm =
  | { kind: "drawer"; type: ScopeReportType }
  | { kind: "page"; href: string };

/**
 * Where to start a report of this type again. A report doesn't store the
 * options it was made with, so "Try again" opens the form, not a re-run.
 */
const REPORT_FORMS: Partial<Record<ReportType, ReportForm>> = {
  ...Object.fromEntries(
    SCOPE_REPORT_UI_ORDER.map((type): [ReportType, ReportForm] => [
      SCOPE_REPORT_REGISTRY[type].prismaReportType,
      { kind: "drawer", type },
    ]),
  ),
  DesignatedPetition: { kind: "page", href: "/petitions" },
  VoterList: { kind: "page", href: "/voter-list-reports" },
  VoterImport: { kind: "page", href: "/admin/voter-import" },
};

export function reportForm(type: ReportType): ReportForm | null {
  return REPORT_FORMS[type] ?? null;
}
