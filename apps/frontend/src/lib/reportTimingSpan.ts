import * as Sentry from "@sentry/nextjs";
import type { ReportType } from "@prisma/client";
import {
  REPORT_STAGES,
  type ReportTimings,
} from "@voter-file-tool/shared-validators";

type FinishedReport = {
  id: string;
  type: ReportType;
  success: boolean;
  /** Can hold a person's name, so only its extension is sent. */
  fileKey: string | undefined;
  requestedAt: Date;
  completedAt: Date;
  timings: ReportTimings;
};

/**
 * The attributes for a finished report's span. `outside_job_ms` is the time the report server
 * didn't see: the request to it and its callback. `untimed_ms` is the part of the job in no stage.
 */
export function reportTimingAttributes({
  id,
  type,
  success,
  fileKey,
  requestedAt,
  completedAt,
  timings,
}: FinishedReport): Record<string, string | number | boolean> {
  const { queueMs, totalMs, slices, stages } = timings;
  const elapsedMs = completedAt.getTime() - requestedAt.getTime();
  const attributes: Record<string, string | number | boolean> = {
    "report.id": id,
    "report.type": type,
    "report.format": /\.(pdf|xlsx)$/.exec(fileKey ?? "")?.[1] ?? "none",
    "report.success": success,
    "report.elapsed_ms": elapsedMs,
    "report.queue_ms": queueMs,
    "report.job_ms": totalMs,
    "report.outside_job_ms": elapsedMs - queueMs - totalMs,
  };
  if (slices !== undefined) attributes["report.slices"] = slices;
  let timedMs = 0;
  for (const stage of REPORT_STAGES) {
    const timing = stages[stage];
    if (!timing) continue;
    timedMs += timing.ms;
    attributes[`report.stage.${stage}_ms`] = timing.ms;
  }
  attributes["report.untimed_ms"] = totalMs - timedMs;
  return attributes;
}

/** Adds a finished report's timings to the current request's span. */
export function recordReportTimings(report: FinishedReport): void {
  const span = Sentry.getActiveSpan();
  if (!span) return;
  Sentry.getRootSpan(span).setAttributes(reportTimingAttributes(report));
}
