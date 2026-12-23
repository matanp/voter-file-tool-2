import * as Sentry from "@sentry/nextjs";
import { scrubInviteTokens, scrubSentryEvent } from "~/lib/scrubTelemetry";

/**
 * Sentry session replay with invite tokens removed. Replays skip `beforeSend`,
 * and `beforeAddRecordingEvent` sees only the SDK's own breadcrumbs and spans.
 * The page URL and link targets inside a recording are reachable only through
 * the recorder's `packFn`, which the SDK doesn't expose, so this sets it on the
 * private options. If those options are gone, replay is left out.
 */
export function scrubbedReplayIntegrations() {
  const replay = Sentry.replayIntegration({
    beforeAddRecordingEvent: scrubInviteTokens,
  });
  const { _recordingOptions: recordingOptions } = replay as unknown as {
    _recordingOptions?: { packFn?: <T>(event: T) => T };
  };
  if (!recordingOptions) return [];
  recordingOptions.packFn = scrubInviteTokens;

  return [
    replay,
    {
      name: "ScrubReplayEvent",
      // The event sent with each recording segment lists the URLs visited.
      processEvent: (event: Sentry.Event) =>
        event.type === "replay_event" ? scrubSentryEvent(event) : event,
    },
  ];
}
