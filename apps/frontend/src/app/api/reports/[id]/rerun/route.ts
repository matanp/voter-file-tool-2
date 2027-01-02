/**
 * POST /api/reports/[id]/rerun: runs one of the caller's failed reports again
 * with its saved options, on the same row. The caller's privilege and
 * jurisdiction are checked as they are now, not as they were the first time.
 */
import { type NextRequest, NextResponse } from "next/server";
import { JobStatus, Prisma, PrivilegeLevel } from "@prisma/client";
import type {
  ErrorResponse,
  GenerateReportFrontendResponse,
} from "@voter-file-tool/shared-validators";
import { assertMayGenerate, startReportJob } from "~/app/api/lib/reportJobs";
import { HttpError } from "~/app/api/lib/routeErrors";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import prisma from "~/lib/prisma";
import { savedReportOptions } from "~/lib/reportOptions";

type RouteContext = { params?: Promise<{ id: string }> };

const NOT_FAILED =
  "This report is already running or finished. Look for it under All.";

async function rerunReportHandler(
  _req: NextRequest,
  session: PrivilegedSession,
  ...contextArgs: unknown[]
): Promise<NextResponse<GenerateReportFrontendResponse | ErrorResponse>> {
  const params = (contextArgs[0] as RouteContext | undefined)?.params;
  if (!params) throw new HttpError(404, "Report not found or access denied");
  const { id } = await params;

  const mine = { id, generatedById: session.user.id, deleted: false };
  const report = await prisma.report.findFirst({
    where: mine,
    select: { status: true, options: true, attempt: true },
  });
  if (!report) throw new HttpError(404, "Report not found or access denied");
  if (report.status !== JobStatus.FAILED) throw new HttpError(409, NOT_FAILED);

  const options = savedReportOptions(report.options);
  if (!options) {
    throw new HttpError(
      409,
      "This report's options aren't saved. Open its form to generate it again.",
    );
  }
  await assertMayGenerate(options, session.user);

  // Matching the attempt as well as the status means only one of two quick
  // clicks starts a job, even if the first one's job has already failed.
  const attempt = report.attempt + 1;
  const { count } = await prisma.report.updateMany({
    where: { ...mine, status: JobStatus.FAILED, attempt: report.attempt },
    data: {
      status: JobStatus.PENDING,
      attempt,
      // `failLostReports` counts from here.
      requestedAt: new Date(),
      completedAt: null,
      metadata: Prisma.DbNull,
      timings: Prisma.DbNull,
    },
  });
  if (count === 0) throw new HttpError(409, NOT_FAILED);

  return NextResponse.json(
    await startReportJob(options, session.user, { id, attempt }),
  );
}

export const POST = withPrivilege(
  PrivilegeLevel.RequestAccess,
  rerunReportHandler,
);
