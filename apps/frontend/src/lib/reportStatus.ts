import { z } from "zod";

/**
 * What GET /api/reports/[id] answers: a report's status, and its download URL
 * once it has a file.
 */
export const reportStatusResponseSchema = z.object({
  status: z.enum(["PENDING", "PROCESSING", "COMPLETED", "FAILED"]),
  url: z.string().nullable(),
});
export type ReportStatusResponse = z.infer<typeof reportStatusResponseSchema>;

/**
 * A status from either source: the Ably message reportComplete publishes
 * (`url` on success, `error` on failure) or a status check.
 */
export const reportStatusUpdateSchema = z.object({
  status: reportStatusResponseSchema.shape.status,
  url: z.string().nullish(),
  error: z.string().optional(),
});
export type ReportStatusUpdate = z.infer<typeof reportStatusUpdateSchema>;

/**
 * One status check: the report's status, `gone` when the server doesn't know
 * it (deleted, or not the caller's), or `retry` when this check didn't work.
 */
export type ReportStatusCheck =
  | { kind: "status"; report: ReportStatusResponse }
  | { kind: "gone" }
  | { kind: "retry" };

/** Ask the server for one of the caller's reports' status. Never throws. */
export async function fetchReportStatus(
  reportId: string,
): Promise<ReportStatusCheck> {
  try {
    const res = await fetch(`/api/reports/${encodeURIComponent(reportId)}`);
    if (res.status === 404) return { kind: "gone" };
    if (!res.ok) return { kind: "retry" };
    const parsed = reportStatusResponseSchema.safeParse(await res.json());
    return parsed.success
      ? { kind: "status", report: parsed.data }
      : { kind: "retry" };
  } catch {
    return { kind: "retry" };
  }
}
