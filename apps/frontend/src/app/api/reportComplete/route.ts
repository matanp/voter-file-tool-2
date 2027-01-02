import { JobStatus, Prisma } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import type { z } from "zod";
import {
  reportCompleteWebhookPayloadSchema,
  type ReportCompleteWebhookPayload,
  type ReportCompleteResponse,
  type ErrorResponse,
} from "@voter-file-tool/shared-validators";
import prisma from "~/lib/prisma";
import { isLostReport } from "~/lib/lostReports";
import { refusalMetadata } from "~/lib/reportRefusal";
import { recordReportTimings } from "~/lib/reportTimingSpan";
import * as Ably from "ably";
import { parseReportJobId } from "~/lib/reportJobId";
import { reportStatusChannel } from "~/lib/reportStatusChannel";
import { withBackendCheck } from "~/app/api/lib/withPrivilege";
import { HttpError, routeLabel } from "~/app/api/lib/routeErrors";
import { reportCompleteVerifier } from "./reportCompleteVerifier";

/**
 * Each failing field as `path (code)`. The payload's schema has no free-form
 * keys, so a path never holds a value from the payload.
 */
function failedFields(
  issues: z.core.$ZodIssue[],
  parent: PropertyKey[] = [],
): string[] {
  return issues.flatMap((issue) => {
    const path = [...parent, ...issue.path];
    return issue.code === "invalid_union" && issue.errors.length > 0
      ? issue.errors.flatMap((branch) => failedFields(branch, path))
      : [`${path.join(".") || "body"} (${issue.code})`];
  });
}

async function reportCompleteHandler(
  req: NextRequest,
  { rawBody }: { rawBody: string },
): Promise<NextResponse<ReportCompleteResponse | ErrorResponse>> {
  // Parse and validate the JSON payload
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch (error) {
    console.error("Invalid JSON payload:", error);
    const errorResponse: ErrorResponse = {
      error: "Invalid JSON payload",
    };
    return NextResponse.json(errorResponse, { status: 400 });
  }

  // The caller is our own report server and doesn't retry, so a payload that
  // fails the schema leaves the report in PROCESSING until `failLostReports` fails
  // it. Record exactly what failed:
  // the wrapper's plain 422 is unlogged and flattens errors inside `metadata`.
  const parsed = reportCompleteWebhookPayloadSchema.safeParse(body);
  if (!parsed.success) {
    console.error("Report callback failed validation:", parsed.error);
    Sentry.captureException(parsed.error, {
      tags: { route: routeLabel(req) },
      // The error's own message is JSON over many lines, and an event keeps
      // only the first line of a message.
      extra: { failedFields: failedFields(parsed.error.issues) },
    });
    throw new HttpError(422, "Invalid request data", {
      details: parsed.error.issues,
    });
  }
  const {
    success,
    jobId,
    url,
    error,
    refusal,
    metadata,
    timings,
  }: ReportCompleteWebhookPayload = parsed.data;

  const { id: reportId, attempt } = parseReportJobId(jobId);

  const existingReport = await prisma.report.findUnique({
    where: { id: reportId },
    select: {
      status: true,
      metadata: true,
      generatedById: true,
      attempt: true,
      ReportType: true,
      requestedAt: true,
    },
  });

  if (!existingReport) {
    const errorResponse: ErrorResponse = {
      error: "Report not found",
    };
    return NextResponse.json(errorResponse, { status: 404 });
  }

  const skipped = (reason: string) => {
    console.warn(`Report ${reportId}: skipping its job's answer, ${reason}`);
    const response: ReportCompleteResponse = { received: true, skipped: true };
    return NextResponse.json(response, { status: 200 });
  };
  const RERUN = "because the report has been run again since";

  if (existingReport.attempt !== attempt) return skipped(RERUN);

  // Only process updates if the report is in PROCESSING status
  // This prevents regressing terminal statuses and makes the endpoint idempotent.
  // The one exception: a job that was only slow, not lost, still counts when it succeeds.
  const lateSuccess = success && isLostReport(existingReport);
  if (existingReport.status !== JobStatus.PROCESSING && !lateSuccess) {
    return skipped(`because its status is ${existingReport.status}`);
  }

  const completedAt = new Date();
  let data: Prisma.ReportUpdateManyMutationInput;
  if (success) {
    // Data-driven approach: If the report-server provides a URL, the job generated a file.
    // If no URL is provided, the job completed without generating a downloadable file (e.g., voter imports).
    // This makes the code maintainable - no need to hardcode which report types produce files.
    data = {
      status: JobStatus.COMPLETED,
      completedAt,
      // Only set fileKey if URL is provided
      ...(url ? { fileKey: url } : {}),
      // Metadata if provided (e.g., voter import statistics). Otherwise cleared, so a
      // finished report doesn't keep the reason `failLostReports` failed it.
      metadata: metadata ? (metadata as Prisma.InputJsonValue) : Prisma.DbNull,
    };
  } else {
    console.error("Job failed:", error);
    data = {
      status: JobStatus.FAILED,
      completedAt,
      // Never `error`: it can quote voter data.
      ...(refusal ? { metadata: refusalMetadata(refusal) } : {}),
    };
  }

  // The attempt is checked again in the write itself: a lost report can be
  // rerun between the read above and here.
  const { count } = await prisma.report.updateMany({
    where: { id: reportId, attempt },
    data: { ...data, timings: timings ?? Prisma.DbNull },
  });
  if (count === 0) return skipped(RERUN);

  if (timings) {
    recordReportTimings({
      id: reportId,
      type: existingReport.ReportType,
      success,
      fileKey: url,
      requestedAt: existingReport.requestedAt,
      completedAt,
      timings,
    });
  }

  // The report is saved. Telling a watching browser is best effort: without
  // Ably it polls the report's status instead, so a missing key or a failed
  // publish must not fail the request.
  const ablyKey = process.env.ABLY_API_KEY;
  if (ablyKey) {
    try {
      const ablyMessage = {
        jobId: reportId,
        status: success ? JobStatus.COMPLETED : JobStatus.FAILED,
      };
      await new Ably.Rest(ablyKey).channels
        .get(reportStatusChannel(existingReport.generatedById, reportId))
        .publish("report", ablyMessage);
    } catch (publishError) {
      console.error(
        `Report ${reportId} saved, but the Ably status publish failed:`,
        publishError,
      );
    }
  }

  const response: ReportCompleteResponse = {
    received: true,
  };
  return NextResponse.json(response, { status: 200 });
}

export const POST = withBackendCheck(
  reportCompleteVerifier,
  reportCompleteHandler,
);
