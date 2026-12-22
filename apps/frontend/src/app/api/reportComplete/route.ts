import { JobStatus, Prisma } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import {
  reportCompleteWebhookPayloadSchema,
  type ReportCompleteWebhookPayload,
  type ReportCompleteResponse,
  type ErrorResponse,
} from "@voter-file-tool/shared-validators";
import prisma from "~/lib/prisma";
import { isLostReport } from "~/lib/lostReports";
import { refusalMetadata } from "~/lib/reportRefusal";
import * as Ably from "ably";
import { getPresignedReadUrl } from "~/lib/s3Utils";
import { withBackendCheck } from "~/app/api/lib/withPrivilege";
import { HttpError, routeLabel } from "~/app/api/lib/routeErrors";
import { reportCompleteVerifier } from "./reportCompleteVerifier";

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
    Sentry.captureException(parsed.error, { tags: { route: routeLabel(req) } });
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
  }: ReportCompleteWebhookPayload = parsed.data;

  const existingReport = await prisma.report.findUnique({
    where: { id: jobId },
    select: { status: true, metadata: true },
  });

  if (!existingReport) {
    const errorResponse: ErrorResponse = {
      error: "Report not found",
    };
    return NextResponse.json(errorResponse, { status: 404 });
  }

  // Only process updates if the report is in PROCESSING status
  // This prevents regressing terminal statuses and makes the endpoint idempotent.
  // The one exception: a job that was only slow, not lost, still counts when it succeeds.
  const lateSuccess = success && isLostReport(existingReport);
  if (existingReport.status !== JobStatus.PROCESSING && !lateSuccess) {
    console.warn(
      `Report ${jobId} is not in PROCESSING status (current: ${existingReport.status}), skipping update`,
    );
    const response: ReportCompleteResponse = {
      received: true,
      skipped: true,
    };
    return NextResponse.json(response, { status: 200 });
  }
  if (success) {
    // Data-driven approach: If the report-server provides a URL, the job generated a file.
    // If no URL is provided, the job completed without generating a downloadable file (e.g., voter imports).
    // This makes the code maintainable - no need to hardcode which report types produce files.

    await prisma.report.update({
      where: {
        id: jobId,
      },
      data: {
        status: JobStatus.COMPLETED,
        completedAt: new Date(),
        // Only set fileKey if URL is provided
        ...(url ? { fileKey: url } : {}),
        // Metadata if provided (e.g., voter import statistics). Otherwise cleared, so a
        // finished report doesn't keep the reason `failLostReports` failed it.
        metadata: metadata
          ? (metadata as Prisma.InputJsonValue)
          : Prisma.DbNull,
      },
    });
  } else {
    console.error("Job failed:", error);

    await prisma.report.update({
      where: {
        id: jobId,
      },
      data: {
        status: JobStatus.FAILED,
        completedAt: new Date(),
        // Never `error`: it can quote voter data.
        ...(refusal ? { metadata: refusalMetadata(refusal) } : {}),
      },
    });
  }

  // The report is saved. Telling a watching browser is best effort: without
  // Ably it polls the report's status instead, so a missing key or a failed
  // publish must not fail the request.
  const ablyKey = process.env.ABLY_API_KEY;
  if (ablyKey) {
    try {
      const ablyMessage = {
        jobId,
        status: success ? JobStatus.COMPLETED : JobStatus.FAILED,
        ...(success
          ? { url: url ? await getPresignedReadUrl(url) : undefined }
          : { error }),
        timestamp: new Date().toISOString(),
      };
      await new Ably.Rest(ablyKey).channels
        .get(`report-status-${jobId}`)
        .publish("report", ablyMessage);
    } catch (publishError) {
      console.error(
        `Report ${jobId} saved, but the Ably status publish failed:`,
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
