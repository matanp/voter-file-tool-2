import { JobStatus, type Prisma } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import {
  reportCompleteWebhookPayloadSchema,
  type ReportCompleteWebhookPayload,
  type ReportCompleteResponse,
  type ErrorResponse,
} from "@voter-file-tool/shared-validators";
import prisma from "~/lib/prisma";
import * as Ably from "ably";
import { getPresignedReadUrl } from "~/lib/s3Utils";
import { withBackendCheck } from "~/app/api/lib/withPrivilege";
import { reportCompleteVerifier } from "./reportCompleteVerifier";

async function reportCompleteHandler(
  req: NextRequest,
  { rawBody }: { rawBody: string },
): Promise<NextResponse<ReportCompleteResponse | ErrorResponse>> {
  try {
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

    // Validate payload schema
    const validationResult = reportCompleteWebhookPayloadSchema.safeParse(body);
    if (!validationResult.success) {
      console.error("Payload validation failed:", validationResult.error);
      const errorResponse: ErrorResponse = {
        error: "Invalid payload",
        details: validationResult.error.errors,
      };
      return NextResponse.json(errorResponse, { status: 400 });
    }

    const {
      success,
      jobId,
      url,
      error,
      metadata,
    }: ReportCompleteWebhookPayload = validationResult.data;

    const existingReport = await prisma.report.findUnique({
      where: { id: jobId },
      select: { status: true },
    });

    if (!existingReport) {
      const errorResponse: ErrorResponse = {
        error: "Report not found",
      };
      return NextResponse.json(errorResponse, { status: 404 });
    }

    // Only process updates if the report is in PROCESSING status
    // This prevents regressing terminal statuses and makes the endpoint idempotent
    if (existingReport.status !== JobStatus.PROCESSING) {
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
          // Store metadata if provided (e.g., voter import statistics)
          ...(metadata ? { metadata: metadata as Prisma.InputJsonValue } : {}),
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
  } catch (err) {
    console.error("Error in report complete endpoint:", err);
    const errorResponse: ErrorResponse = {
      error: "Internal Server Error",
    };
    return NextResponse.json(errorResponse, { status: 500 });
  }
}

export const POST = withBackendCheck(
  reportCompleteVerifier,
  reportCompleteHandler,
);
