import { z } from "zod";

/** Longest report title a rename may set; the title also names the downloaded file. */
export const REPORT_TITLE_MAX_LENGTH = 200;

export const REPORTS_HUB_FILTERS = ["all", "mine", "public", "failed"] as const;
export type ReportsHubFilter = (typeof REPORTS_HUB_FILTERS)[number];

/**
 * Query for the /reports list, shared by the page's URL and GET /api/reports.
 * A bad value falls back to its default rather than failing: a mangled
 * bookmark should still open the list. Other params (e.g. `qa_agent`) are
 * ignored, so the object isn't strict.
 */
export const reportsHubQuerySchema = z.object({
  filter: z.enum(REPORTS_HUB_FILTERS).catch("all"),
  // Past the end is fine: loadReportsHub clamps to the last page.
  page: z.coerce
    .number()
    .int()
    .min(1)
    .catch(1)
    .transform((page) => Math.min(page, 10000)),
});

export type ReportsHubQuery = z.infer<typeof reportsHubQuerySchema>;

/**
 * Query for GET /api/reports/[id]/file. `inline` opens the file in the tab,
 * `attachment` (the default) saves it. A bad value falls back to the default.
 */
export const reportFileQuerySchema = z.object({
  disposition: z.enum(["attachment", "inline"]).catch("attachment"),
});

export type ReportFileQuery = z.infer<typeof reportFileQuerySchema>;
