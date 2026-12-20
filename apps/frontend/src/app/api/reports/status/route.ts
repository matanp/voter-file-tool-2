import { type NextRequest, NextResponse } from "next/server";
import {
  withPrivilege,
  type SessionWithUser,
} from "~/app/api/lib/withPrivilege";
import { loadReportJobsStatus } from "~/lib/reportsHub";

/**
 * GET /api/reports/status: the signed-in user's `ReportJobsStatus`. The
 * /reports page polls this and reloads its list when the signature differs
 * from the one it loaded with. No rows or files, so it's cheap to poll.
 */
async function getReportsStatusHandler(
  _req: NextRequest,
  session: SessionWithUser,
) {
  try {
    return NextResponse.json(await loadReportJobsStatus(session.user.id));
  } catch (error) {
    console.error("Error fetching report job status:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

export const GET = withPrivilege("Authenticated", getReportsStatusHandler);
