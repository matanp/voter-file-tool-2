import { NextResponse } from "next/server";
import { withPrivilege } from "~/app/api/lib/withPrivilege";

/**
 * GET: whether realtime (Ably) is configured. Without it, ReportStatusTracker
 * polls GET /api/reports/[id] instead of subscribing.
 */
async function realtimeStatusHandler() {
  return NextResponse.json({ realtime: Boolean(process.env.ABLY_API_KEY) });
}

export const GET = withPrivilege("Authenticated", realtimeStatusHandler);
