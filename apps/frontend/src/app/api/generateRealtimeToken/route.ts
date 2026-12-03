import { NextResponse } from "next/server";
import * as Ably from "ably";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import type { SessionWithUser } from "~/app/api/lib/withPrivilege";
import type { NextRequest } from "next/server";

async function generateRealtimeTokenHandler(
  _req: NextRequest,
  session: SessionWithUser,
) {
  if (!process.env.ABLY_API_KEY) {
    // Realtime is off; clients check GET first and poll instead.
    return NextResponse.json(
      { realtime: false, error: "Realtime is off" },
      { status: 503 },
    );
  }

  const clientId = session.user.id;
  const ably = new Ably.Rest(process.env.ABLY_API_KEY);
  try {
    const tokenRequest = await ably.auth.createTokenRequest({ clientId });
    return NextResponse.json(tokenRequest, { status: 200 });
  } catch (err) {
    console.error("Ably token creation failed:", err);
    return NextResponse.json(
      { error: "Failed to create realtime token" },
      { status: 502 },
    );
  }
}

/** GET: whether realtime is on, so the client can poll report status instead. */
async function realtimeStatusHandler() {
  return NextResponse.json({ realtime: Boolean(process.env.ABLY_API_KEY) });
}

export const GET = withPrivilege("Authenticated", realtimeStatusHandler);
export const POST = withPrivilege(
  "Authenticated",
  generateRealtimeTokenHandler,
);
