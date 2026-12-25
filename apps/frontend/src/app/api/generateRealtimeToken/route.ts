import { NextResponse } from "next/server";
import * as Ably from "ably";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import type { SessionWithUser } from "~/app/api/lib/withPrivilege";
import { reportStatusChannel } from "~/lib/reportStatusChannel";
import type { NextRequest } from "next/server";

async function generateRealtimeTokenHandler(
  _req: NextRequest,
  session: SessionWithUser,
) {
  if (!process.env.ABLY_API_KEY) {
    // Realtime is off; clients check /api/realtimeStatus first and poll instead.
    return NextResponse.json(
      { realtime: false, error: "Realtime is off" },
      { status: 503 },
    );
  }

  const clientId = session.user.id;
  const ably = new Ably.Rest(process.env.ABLY_API_KEY);
  try {
    const tokenRequest = await ably.auth.createTokenRequest({
      clientId,
      // Without a capability, the token gets everything the API key can do.
      capability: { [reportStatusChannel(clientId, "*")]: ["subscribe"] },
    });
    return NextResponse.json(tokenRequest, { status: 200 });
  } catch (err) {
    console.error("Ably token creation failed:", err);
    return NextResponse.json(
      { error: "Failed to create realtime token" },
      { status: 502 },
    );
  }
}

export const POST = withPrivilege(
  "Authenticated",
  generateRealtimeTokenHandler,
);
