import * as Ably from "ably";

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

/**
 * Whether the server has realtime (Ably) configured. Asked once per page
 * load. If the check itself fails, assume realtime is on, as before.
 */
export function isRealtimeEnabled(): Promise<boolean> {
  realtimeEnabled ??= fetch("/api/generateRealtimeToken")
    .then(async (res) => {
      if (!res.ok) return true;
      const body = (await res.json()) as { realtime?: unknown };
      return body.realtime !== false;
    })
    .catch(() => true);
  return realtimeEnabled;
}

/** Test hook: forget the cached answer. */
export function resetRealtimeEnabledForTests() {
  realtimeEnabled = null;
}
