import { type NextRequest, NextResponse } from "next/server";
import {
  generateReportSchema,
  type GenerateReportData,
  type GenerateReportFrontendResponse,
  type ErrorResponse,
  getPrismaReportType,
  validateReportType,
  isScopedReportData,
  checkImportVersion,
  layoutCountyRefusal,
} from "@voter-file-tool/shared-validators";
import { withPrivilege, type PrivilegedSession } from "../lib/withPrivilege";
import prisma from "~/lib/prisma";
import { PrivilegeLevel, JobStatus } from "@prisma/client";
import { assertMayGenerate, startReportJob } from "~/app/api/lib/reportJobs";
import { HttpError, readJson } from "~/app/api/lib/routeErrors";
import { instantYear } from "~/lib/dateUtils";
import {
  toElectionDay,
  upcomingPrimaries,
} from "~/lib/electionDateUtils";
import { getMostRecentImportVersion } from "@voter-file-tool/shared-prisma";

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

/** Throws a 409 unless the petition names an upcoming primary on record. */
async function assertPetitionNamesUpcomingPrimary(
  electionDate: string,
): Promise<void> {
  const primaries = upcomingPrimaries(
    (await prisma.electionDate.findMany({ where: { isPrimary: true } })).map(
      toElectionDay,
    ),
  );
  if (!primaries.some(({ date }) => date === electionDate)) {
    throw new HttpError(
      409,
      "A petition can name only an upcoming primary. Pick another election date.",
    );
  }
}

export const POST = withPrivilege(
  PrivilegeLevel.RequestAccess,
  async (
    req: NextRequest,
    session: PrivilegedSession,
  ): Promise<NextResponse<GenerateReportFrontendResponse | ErrorResponse>> => {
    const reportData: GenerateReportData = await readJson(
      req,
      generateReportSchema,
    );

    await assertMayGenerate(reportData, session.user);

    if (reportData.type === "voterImport") {
      const countyRefusal = layoutCountyRefusal(reportData.layout);
      if (countyRefusal) throw new HttpError(409, countyRefusal);
      await assertImportVersionAllowed(reportData);
    }

    if (reportData.type === "designatedPetition") {
      await assertPetitionNamesUpcomingPrimary(reportData.payload.electionDate);
    }

    const reportType = getPrismaReportType(validateReportType(reportData.type));

    const report = await prisma.report.create({
      data: {
        generatedById: session.user.id,
        ReportType: reportType,
        title: reportData.name,
        description: reportData.description,
        status: JobStatus.PENDING,
        // Only these types: the others' options can hold voters' names or searches.
        ...(isScopedReportData(reportData) ? { options: reportData } : {}),
      },
    });

    return NextResponse.json(
      await startReportJob(reportData, session.user, {
        id: report.id,
        attempt: 1,
      }),
    );
  },
);
