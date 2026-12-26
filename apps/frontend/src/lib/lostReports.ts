import { JobStatus, ReportType, type Prisma } from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import prisma from "~/lib/prisma";
import { reportJobId } from "~/lib/reportJobId";

const MINUTE_MS = 60 * 1000;

const SENTRY_FLUSH_MS = 2000;

/**
 * How long after it was requested an unfinished report counts as lost. The
 * report server runs two jobs at a time, so this covers waiting in its queue
 * as well as running. Slowest seen (report-server-provisioning/39 and /24): a
 * full voter import, about 4.5 minutes; a 134-page PDF, just over a minute.
 * A job that outlasts this is still accepted when it finishes: see
 * `isLostReport`'s use in POST /api/reportComplete.
 */
export const LOST_AFTER_MS = {
  /** Long enough to wait behind two slow imports. */
  file: 60 * MINUTE_MS,
  /** Longer, because imports run one at a time, so one can wait behind several others. */
  voterImport: 180 * MINUTE_MS,
};

/** Kept in `Report.metadata` while a report is failed because its job was lost. */
const LOST_METADATA = {
  failureReason: "job_lost",
} satisfies Prisma.InputJsonObject;

/** Failed by `failLostReports`, not by the job itself or by a refused start. */
export function isLostReport(report: {
  status: JobStatus;
  metadata: Prisma.JsonValue;
}): boolean {
  const { status, metadata } = report;
  return (
    status === JobStatus.FAILED &&
    metadata !== null &&
    typeof metadata === "object" &&
    !Array.isArray(metadata) &&
    metadata.failureReason === LOST_METADATA.failureReason
  );
}

const UNFINISHED = {
  deleted: false,
  status: { in: [JobStatus.PENDING, JobStatus.PROCESSING] },
} satisfies Prisma.ReportWhereInput;

/**
 * Marks the user's reports whose job was lost (a report-server restart, a
 * crash, a refused callback) as FAILED, and sends one Sentry event for each.
 * Nothing else ends those reports. Call it before reading report statuses.
 * Never throws: a problem here must not take down the page that reads them.
 */
export async function failLostReports(userId: string): Promise<void> {
  try {
    const now = Date.now();
    const lost = await prisma.report.findMany({
      where: {
        ...UNFINISHED,
        generatedById: userId,
        OR: [
          {
            ReportType: { not: ReportType.VoterImport },
            requestedAt: { lt: new Date(now - LOST_AFTER_MS.file) },
          },
          {
            ReportType: ReportType.VoterImport,
            requestedAt: { lt: new Date(now - LOST_AFTER_MS.voterImport) },
          },
        ],
      },
      select: { id: true, attempt: true, ReportType: true, requestedAt: true },
    });
    if (lost.length === 0) return;
    try {
      await Promise.all(lost.map((report) => failLostReport(report, now)));
    } finally {
      // Each event is sent only once, and Vercel can freeze a route handler as
      // soon as it answers. Only a read that finds a lost report waits here.
      await Sentry.flush(SENTRY_FLUSH_MS);
    }
  } catch (error) {
    console.error("Couldn't check for lost reports:", error);
    Sentry.captureException(error, { tags: { check: "lost-reports" } });
  }
}

async function failLostReport(
  report: {
    id: string;
    attempt: number;
    ReportType: ReportType;
    requestedAt: Date;
  },
  now: number,
): Promise<void> {
  // The status is checked again in the write itself, so a report that finished
  // since it was read stays finished, and only one of two readers gets a count.
  // The attempt keeps a rerun started since then from being failed instead.
  const { count } = await prisma.report.updateMany({
    where: { ...UNFINISHED, id: report.id, attempt: report.attempt },
    data: {
      status: JobStatus.FAILED,
      completedAt: new Date(now),
      metadata: LOST_METADATA,
    },
  });
  if (count === 0) return;

  // No title or name: they can hold a person's name.
  Sentry.captureMessage("Report job lost", {
    level: "error",
    // One issue per run of a report, so a "new issue" alert fires for each.
    fingerprint: ["report-job-lost", reportJobId(report)],
    tags: { report_type: report.ReportType },
    extra: {
      reportId: report.id,
      ageMinutes: Math.round((now - report.requestedAt.getTime()) / MINUTE_MS),
    },
  });
}
