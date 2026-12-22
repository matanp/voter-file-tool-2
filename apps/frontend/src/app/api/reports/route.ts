import { type NextRequest, NextResponse } from "next/server";
import {
  withPrivilege,
  type SessionWithUser,
} from "~/app/api/lib/withPrivilege";
import { loadReportsHub } from "~/lib/reportsHub";
import { reportsHubQuerySchema } from "~/lib/validations/reports";

/**
 * GET /api/reports: the /reports page's list for the signed-in user (their
 * jobs plus other people's public reports), as `ReportsHubData`. The page
 * server-renders the same loader, so this serves its later loads.
 */
async function getReportsHandler(req: NextRequest, session: SessionWithUser) {
  const { searchParams } = new URL(req.url);
  const query = reportsHubQuerySchema.parse({
    filter: searchParams.get("filter") ?? undefined,
    page: searchParams.get("page") ?? undefined,
  });

  const data = await loadReportsHub(session.user.id, query);
  return NextResponse.json(data);
}

export const GET = withPrivilege("Authenticated", getReportsHandler);
