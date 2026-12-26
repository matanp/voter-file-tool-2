import { ReportType } from "@prisma/client";
import type { HubReport } from "~/lib/reportsHub";

const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  CommitteeReport: "Committee Roster",
  DesignatedPetition: "Designated Petition",
  VoterList: "Voter List",
  AbsenteeReport: "Absentee Report",
  VoterImport: "Voter Import",
  SignInSheet: "Sign-In Sheet",
  DesignationWeightSummary: "Designation Weight Summary",
  VacancyReport: "Vacancy Report",
  ChangesReport: "Changes Report",
  PetitionOutcomesReport: "Petition Outcomes Report",
};

/** The user-facing name of a report type (matches the Generate Report cards). */
export const formatReportType = (reportType: ReportType) =>
  REPORT_TYPE_LABELS[reportType];

type NamedReport = Pick<HubReport, "title" | "reportType">;

/**
 * Drops the " - November 18, 2026" the report forms append to default
 * names; the row shows the date itself.
 */
export function shortReportTitle(title: string): string {
  return title.replace(/\s+-\s+[A-Z][a-z]+ \d{1,2}, \d{4}$/, "");
}

/** A report's name as the row shows it, without the date suffix. */
export function reportDisplayTitle(report: NamedReport): string {
  return shortReportTitle(reportFullTitle(report));
}

export function reportFullTitle(report: NamedReport): string {
  return report.title?.trim()
    ? report.title
    : `Untitled ${formatReportType(report.reportType)}`;
}

/**
 * The app route that signs the file's URL on each click, so a link on a page
 * left open never goes stale. `inline` opens it in the tab instead of saving.
 */
export function reportFileHref(id: string, inline = false): string {
  return `/api/reports/${id}/file${inline ? "?disposition=inline" : ""}`;
}

/** Why a lost report failed and what to do. An import may have saved some rows. */
export function lostReportMessage(type: ReportType): string {
  return type === ReportType.VoterImport
    ? "This import didn't finish, and part of the file may already be saved. Please import the file again."
    : "This report didn't finish. Please try again.";
}

/** The same rule as the file route's: a stored file, and not an import. */
export function hasOpenableFile(
  report: Pick<HubReport, "hasFile" | "reportType" | "fileType">,
): boolean {
  return (
    report.hasFile &&
    report.reportType !== ReportType.VoterImport &&
    report.fileType !== null
  );
}
