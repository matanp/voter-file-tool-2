import * as Ably from "ably";
import { z } from "zod";

const realtimeStatusSchema = z.object({ realtime: z.boolean() });

let ablyClient: Ably.Realtime | null = null;

export function getAblyClient() {
  if (!ablyClient) {
    ablyClient = new Ably.Realtime({
      authUrl: "/api/generateRealtimeToken",
      authMethod: "POST",
    });
  }
  return ablyClient;
}

let realtimeEnabled: Promise<boolean> | null = null;

/** How many times to ask before giving up, and how long to wait between. */
export const REALTIME_CHECK_ATTEMPTS = 3;
export const REALTIME_CHECK_RETRY_MS = 1000;

async function askRealtimeStatus(): Promise<boolean | null> {
  try {
    const res = await fetch("/api/realtimeStatus");
    if (!res.ok) return null;
    const body = realtimeStatusSchema.safeParse(await res.json());
    return body.success ? body.data.realtime : null;
  } catch {
    return null;
  }
}

async function checkRealtime(): Promise<boolean> {
  for (let attempt = 1; attempt <= REALTIME_CHECK_ATTEMPTS; attempt++) {
    const answer = await askRealtimeStatus();
    if (answer !== null) return answer;
    if (attempt < REALTIME_CHECK_ATTEMPTS) {
      await new Promise((resolve) =>
        setTimeout(resolve, REALTIME_CHECK_RETRY_MS),
      );
    }
  }
  // Still no answer: forget this one so the next report asks again.
  realtimeEnabled = null;
  return true;
}

/**
 * Whether the server has realtime (Ably) configured. An answer is kept for the
 * page load. If the server can't be asked after a few tries, assume realtime
 * is on (how the app worked before Ably was optional) and ask again next time.
 */
export function isRealtimeEnabled(): Promise<boolean> {
  realtimeEnabled ??= checkRealtime();
  return realtimeEnabled;
}
