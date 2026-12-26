import { gzipSync } from "node:zlib";
import { JobStatus, PrivilegeLevel } from "@prisma/client";
import {
  getScopeReportJurisdictionLabel,
  getUserDisplayName,
  isScopedReportData,
  type EnrichedReportData,
  type GenerateReportData,
  type GenerateReportFrontendResponse,
} from "@voter-file-tool/shared-validators";
import { validateReportJurisdictionAccess } from "~/app/api/lib/committeeValidation";
import { HttpError } from "~/app/api/lib/routeErrors";
import type { PrivilegedSession } from "~/app/api/lib/withPrivilege";
import prisma from "~/lib/prisma";
import { reportJobId, type ReportAttempt } from "~/lib/reportJobId";
import { hasPrivilegeFor } from "~/lib/utils";
import { signStartJob } from "~/lib/webhookUtils";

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

/** Throws a 403 unless the user's actual privilege and jurisdiction allow this report. */
export async function assertMayGenerate(
  reportData: GenerateReportData,
  user: PrivilegedSession["user"],
): Promise<void> {
  if (!hasPrivilegeFor(user.privilegeLevel, MIN_PRIVILEGE[reportData.type])) {
    throw new HttpError(
      403,
      `Only admins can generate ${reportData.type} reports.`,
    );
  }

  if (isScopedReportData(reportData)) {
    const denied = await validateReportJurisdictionAccess(
      reportData,
      user.id,
      user.privilegeLevel,
      getScopeReportJurisdictionLabel(reportData.type),
      hasPrivilegeFor,
    );
    if (denied) throw new HttpError(403, denied.error);
  }
}

/**
 * Sends a PENDING report's job to the report server and marks it PROCESSING.
 * Check `assertMayGenerate` first. If the job can't start, the report is marked
 * FAILED and the error is thrown.
 */
export async function startReportJob(
  reportData: GenerateReportData,
  user: PrivilegedSession["user"],
  report: ReportAttempt,
): Promise<GenerateReportFrontendResponse> {
  const reportId = report.id;

  try {
    const enrichedBase = {
      ...reportData,
      reportAuthor: getUserDisplayName(user.id, user.name, user.email),
      jobId: reportJobId(report),
    };
    // Petition results in the Changes Report are Admin-only; the worker
    // hides them unless told otherwise. Decided from actual privilege.
    const enrichedReportData: EnrichedReportData =
      enrichedBase.type === "changesReport"
        ? {
            ...enrichedBase,
            includePetitionOutcomes: hasPrivilegeFor(
              user.privilegeLevel,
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

    return { reportId, jobsAhead: responseData.numJobs };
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
}
