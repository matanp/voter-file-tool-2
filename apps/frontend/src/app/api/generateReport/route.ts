import { type NextRequest, NextResponse } from "next/server";
import {
  generateReportSchema,
  type GenerateReportData,
  type EnrichedReportData,
  type GenerateReportFrontendResponse,
  type ErrorResponse,
  getPrismaReportType,
  validateReportType,
  getScopeReportJurisdictionLabel,
  isScopedReportData,
} from "@voter-file-tool/shared-validators";
import { withPrivilege } from "../lib/withPrivilege";
import prisma from "~/lib/prisma";
import { PrivilegeLevel, JobStatus } from "@prisma/client";
import type { Session } from "next-auth";
import { gzipSync } from "node:zlib";
import { createWebhookSignature } from "~/lib/webhookUtils";
import { getUserDisplayName } from "@voter-file-tool/shared-validators";
import { hasPrivilegeFor } from "~/lib/utils";
import { validateReportJurisdictionAccess } from "~/app/api/lib/committeeValidation";
import { readJson } from "~/app/api/lib/routeErrors";

const PDF_API_BASE = process.env.PDF_SERVER_URL
  ? process.env.PDF_SERVER_URL
  : "http://localhost:8080";

const PDF_API_URL = PDF_API_BASE + "/start-job";

/** Report types that generate or expose petition data; Admin-only. */
const ADMIN_ONLY_PETITION_REPORT_TYPES: ReadonlySet<
  GenerateReportData["type"]
> = new Set<GenerateReportData["type"]>([
  "designatedPetition",
  "petitionOutcomesReport",
]);

export const POST = withPrivilege(
  PrivilegeLevel.RequestAccess,
  async (
    req: NextRequest,
    session: Session,
  ): Promise<NextResponse<GenerateReportFrontendResponse | ErrorResponse>> => {
    const reportData: GenerateReportData = await readJson(
      req,
      generateReportSchema,
    );

    if (!session?.user?.id) {
      throw new Error("Error getting user from session");
    }

    const userPrivilege =
      session.user.privilegeLevel ?? PrivilegeLevel.ReadAccess;

    // 4.7 hardening: legacy ldCommittees is admin-only.
    if (
      reportData.type === "ldCommittees" &&
      !hasPrivilegeFor(userPrivilege, PrivilegeLevel.Admin)
    ) {
      return NextResponse.json(
        {
          error:
            "Only admins can generate countywide ldCommittees reports. Use committeeRoster for leader-scoped rosters.",
        },
        { status: 403 },
      );
    }

    // Petition reports are Admin-only (leader-petition-visibility/01).
    if (
      ADMIN_ONLY_PETITION_REPORT_TYPES.has(reportData.type) &&
      !hasPrivilegeFor(userPrivilege, PrivilegeLevel.Admin)
    ) {
      return NextResponse.json(
        {
          error: `Only admins can generate ${reportData.type} reports.`,
        },
        { status: 403 },
      );
    }

    // SRS 3.2, 3.3, 3.4 — Jurisdiction enforcement for scope-based reports
    if (isScopedReportData(reportData)) {
      const reportLabel = getScopeReportJurisdictionLabel(reportData.type);
      const validationError = await validateReportJurisdictionAccess(
        reportData,
        session.user.id,
        userPrivilege,
        reportLabel,
        hasPrivilegeFor,
      );
      if (validationError) {
        return NextResponse.json(validationError, { status: 403 });
      }
    }

    const reportType = getPrismaReportType(validateReportType(reportData.type));

    const report = await prisma.report.create({
      data: {
        generatedById: session.user.id,
        ReportType: reportType,
        title: reportData.name,
        description: reportData.description,
        status: JobStatus.PENDING,
      },
    });
    const reportId = report.id;

    // From here on the report row exists: if anything fails, mark it FAILED
    // so it doesn't sit PENDING forever, then let the wrapper report the error.
    try {
      const enrichedBase = {
        ...reportData,
        reportAuthor: getUserDisplayName(
          session.user.id,
          session.user.name,
          session.user.email,
        ),
        jobId: reportId,
      };
      // Petition results in the Changes Report are Admin-only; the worker
      // hides them unless told otherwise. Decided from actual privilege.
      const enrichedReportData: EnrichedReportData =
        enrichedBase.type === "changesReport"
          ? {
              ...enrichedBase,
              includePetitionOutcomes: hasPrivilegeFor(
                userPrivilege,
                PrivilegeLevel.Admin,
              ),
            }
          : enrichedBase;

      const gzippedBuffer = gzipSync(JSON.stringify(enrichedReportData));

      // Get webhook secret for HMAC signing
      const webhookSecret = process.env.WEBHOOK_SECRET;
      if (!webhookSecret) {
        throw new Error("WEBHOOK_SECRET environment variable is not set");
      }

      // Create HMAC signature for the gzipped payload
      const signature = createWebhookSignature(
        gzippedBuffer.toString("binary"),
        webhookSecret,
      );

      const response = await fetch(PDF_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-signature": signature,
        },
        body: new Uint8Array(gzippedBuffer),
      });

      const responseData = (await response.json()) as {
        success: boolean;
        message: string;
        numJobs: number;
      };

      if (!response.ok || !responseData.success) {
        throw new Error(`Failed to start report job: ${response.statusText}`);
      }

      await prisma.report.update({
        where: { id: reportId },
        data: { status: JobStatus.PROCESSING },
      });

      const successResponse: GenerateReportFrontendResponse = {
        reportId,
        jobsAhead: responseData.numJobs,
      };
      return NextResponse.json(successResponse, { status: 200 });
    } catch (error) {
      try {
        await prisma.report.update({
          where: { id: reportId },
          data: {
            status: JobStatus.FAILED,
            completedAt: new Date(),
          },
        });
      } catch (updateError) {
        console.error("Failed to update report status to FAILED:", updateError);
      }
      throw error;
    }
  },
);
