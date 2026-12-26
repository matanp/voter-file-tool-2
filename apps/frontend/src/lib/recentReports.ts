import type { GenerateReportData } from "@voter-file-tool/shared-validators";
import type { HubReport } from "~/lib/reportsHub";

/** One of the user's own reports, as the top bar's list gets it. */
export type RecentReport = Pick<
  HubReport,
  | "id"
  | "title"
  | "reportType"
  | "status"
  | "fileType"
  | "hasFile"
  | "requestedAt"
  | "lost"
  | "refusal"
> & {
  /** When it finished or failed; null while it's running. */
  finishedAt: string | null;
  /** What Try again reruns, or null when it can't. */
  rerun: Pick<GenerateReportData, "type" | "format"> | null;
};

/** What GET /api/reports/status answers. */
export type ReportJobsStatus = {
  /** Changes when one of the user's jobs starts, finishes or fails. */
  signature: string;
  running: number;
  failed: number;
  /** Every running report, newest first, then the last few to finish or fail. */
  recent: RecentReport[];
};
