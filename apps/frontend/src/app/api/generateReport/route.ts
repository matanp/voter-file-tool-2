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
  checkImportVersion,
} from "@voter-file-tool/shared-validators";
import { withPrivilege } from "../lib/withPrivilege";
import prisma from "~/lib/prisma";
import { PrivilegeLevel, JobStatus } from "@prisma/client";
import type { Session } from "next-auth";
import { gzipSync } from "node:zlib";
import { signStartJob } from "~/lib/webhookUtils";
import { getUserDisplayName } from "@voter-file-tool/shared-validators";
import { hasPrivilegeFor } from "~/lib/utils";
import { validateReportJurisdictionAccess } from "~/app/api/lib/committeeValidation";
import { HttpError, readJson } from "~/app/api/lib/routeErrors";
import { instantYear } from "~/lib/dateUtils";
import { getMostRecentImportVersion } from "@voter-file-tool/shared-prisma";

const PDF_API_BASE = process.env.PDF_SERVER_URL
  ? process.env.PDF_SERVER_URL
  : "http://localhost:8080";

const PDF_API_URL = PDF_API_BASE + "/start-job";

/**
 * The least privilege that may request each report type. Scoped types open to
 * RequestAccess are limited further by `validateReportJurisdictionAccess`.
 */
const MIN_PRIVILEGE: Record<GenerateReportData["type"], PrivilegeLevel> = {
  voterImport: PrivilegeLevel.Admin,
  absenteeReport: PrivilegeLevel.Admin,
  voterList: PrivilegeLevel.Admin,
  ldCommittees: PrivilegeLevel.Admin,
  designatedPetition: PrivilegeLevel.Admin,
  petitionOutcomesReport: PrivilegeLevel.Admin,
  committeeRoster: PrivilegeLevel.RequestAccess,
  signInSheet: PrivilegeLevel.RequestAccess,
  designationWeightSummary: PrivilegeLevel.RequestAccess,
  vacancyReport: PrivilegeLevel.RequestAccess,
  changesReport: PrivilegeLevel.RequestAccess,
};

/**
 * Throws a 409 if a voter import's version is older than the latest one, or
 * has a warning the user didn't confirm. `unconfirmedWarnings` lists what to
 * send back in `confirmedWarnings` to go ahead.
 */
async function assertImportVersionAllowed(
  data: Extract<GenerateReportData, { type: "voterImport" }>,
): Promise<void> {
  const { refusal, warnings } = checkImportVersion(
    data,
    await getMostRecentImportVersion(prisma),
    instantYear(new Date()),
  );
  if (refusal) throw new HttpError(409, refusal);

  const unconfirmed = warnings.filter(
    ({ code }) => !data.confirmedWarnings?.includes(code),
  );
  if (unconfirmed.length > 0) {
    throw new HttpError(
      409,
      `${unconfirmed.map(({ message }) => message).join(" ")} Confirm to import it anyway.`,
      { unconfirmedWarnings: unconfirmed.map(({ code }) => code) },
    );
  }
}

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

    if (!hasPrivilegeFor(userPrivilege, MIN_PRIVILEGE[reportData.type])) {
      return NextResponse.json(
        { error: `Only admins can generate ${reportData.type} reports.` },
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

    if (reportData.type === "voterImport") {
      await assertImportVersionAllowed(reportData);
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

      const startJobSecret = process.env.START_JOB_SECRET;
      if (!startJobSecret) {
        throw new Error("START_JOB_SECRET environment variable is not set");
      }
      // Without it the job would run, then its callback would be refused.
      if (!process.env.WEBHOOK_SECRET) {
        throw new Error("WEBHOOK_SECRET environment variable is not set");
      }

      const response = await fetch(PDF_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...signStartJob(gzippedBuffer, startJobSecret),
        },
        body: new Uint8Array(gzippedBuffer),
        // Otherwise some Node versions answer a 401 with "fetch failed", which hides a wrong secret.
        credentials: "omit",
      });

      // Checked before parsing: nginx and Express send some refusals as HTML.
      if (!response.ok) {
        throw new Error(
          `The report server refused the job: HTTP ${response.status}`,
        );
      }

      const responseData = (await response.json()) as {
        success: boolean;
        message: string;
        numJobs: number;
      };

      if (!responseData.success) {
        throw new Error("The report server didn't start the job");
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
