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
  return NextResponse.json(await loadReportJobsStatus(session.user.id));
}

export const GET = withPrivilege("Authenticated", getReportsStatusHandler);
