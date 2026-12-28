import * as Sentry from "@sentry/nextjs";
import {
  scrubConsoleBreadcrumb,
  scrubInviteTokens,
  scrubSentryEvent,
} from "~/lib/scrubTelemetry";

type RecordingEvent = Parameters<
  NonNullable<
    NonNullable<
      Parameters<typeof Sentry.replayIntegration>[0]
    >["beforeAddRecordingEvent"]
  >
>[0];

function scrubRecordingEvent(event: RecordingEvent): RecordingEvent {
  const scrubbed = scrubInviteTokens(event);
  if (scrubbed.data.tag === "breadcrumb") {
    scrubbed.data.payload = scrubConsoleBreadcrumb(scrubbed.data.payload);
  }
  return scrubbed;
}

/**
 * Sentry session replay with invite tokens removed and console output cleaned. Replays skip `beforeSend`,
 * and `beforeAddRecordingEvent` sees only the SDK's own breadcrumbs and spans.
 * The page URL and link targets inside a recording are reachable only through
 * the recorder's `packFn`, which the SDK doesn't expose, so this sets it on the
 * private options. If those options are gone, replay is left out.
 */
export function scrubbedReplayIntegrations() {
  const replay = Sentry.replayIntegration({
    beforeAddRecordingEvent: scrubRecordingEvent,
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
