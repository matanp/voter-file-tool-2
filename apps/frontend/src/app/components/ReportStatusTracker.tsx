"use client";

import type * as Ably from "ably";
import { AblyProvider, ChannelProvider, useChannel } from "ably/react";
import { useEffect, useRef, useState } from "react";
import { getAblyClient, isRealtimeEnabled } from "~/lib/ably";
import { trackReportStatus } from "~/lib/analytics";

/** How often to ask for a report's status when realtime is off. */
export const REPORT_STATUS_POLL_MS = 3000;

// Ask early, so the answer is in hand by the time a report is requested.
if (typeof window !== "undefined") void isRealtimeEnabled();

interface ReportStatusTrackerProps {
  reportId: string;
  onComplete?: (url: string) => void;
  onError?: (error: string) => void;
}

export function ReportStatusTracker({
  reportId,
  onComplete,
  onError,
}: ReportStatusTrackerProps) {
  const [realtime, setRealtime] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void isRealtimeEnabled().then((on) => {
      if (live) setRealtime(on);
    });
    return () => {
      live = false;
    };
  }, []);

  if (realtime === null) return null;
  if (!realtime) {
    return (
      <ReportStatusPoller
        reportId={reportId}
        onComplete={onComplete}
        onError={onError}
      />
    );
  }
  return (
    <RealtimeReportStatus
      reportId={reportId}
      onComplete={onComplete}
      onError={onError}
    />
  );
}

function RealtimeReportStatus({
  reportId,
  onComplete,
  onError,
}: ReportStatusTrackerProps) {
  const client = getAblyClient();

  // Use a dynamic channel per report
  const channelName = `report-status-${reportId}`;

  return (
    <AblyProvider client={client}>
      <ChannelProvider channelName={channelName}>
        <ReportStatusSubscriber
          reportId={reportId}
          onComplete={onComplete}
          onError={onError}
          channel={channelName}
        />
      </ChannelProvider>
    </AblyProvider>
  );
}

interface ReportStatusSubscriberProps {
  reportId: string;
  onComplete?: (url: string) => void;
  onError?: (error: string) => void;
  channel: string;
}

function ReportStatusSubscriber({
  reportId,
  onComplete,
  onError,
  channel,
}: ReportStatusSubscriberProps) {
  // Record the final status once, even if Ably redelivers it.
  const tracked = useRef(false);
  useChannel(channel, (message: Ably.Message) => {
    const data = message.data as {
      jobId: string;
      status: "PROCESSING" | "COMPLETED" | "FAILED";
      url?: string;
      error?: string;
    };

    if (
      !tracked.current &&
      (data.status === "COMPLETED" || data.status === "FAILED")
    ) {
      tracked.current = true;
      trackReportStatus(reportId, data.status);
    }

    if (data.status === "COMPLETED" && data.url && onComplete) {
      onComplete(data.url);
    }

    if (data.status === "FAILED" && data.error && onError) {
      onError(data.error);
    }
  });

  return null;
}

/**
 * Realtime is off (no Ably key, e.g. a local or offline copy): ask the server
 * for the report's status every few seconds until it finishes.
 */
function ReportStatusPoller({
  reportId,
  onComplete,
  onError,
}: ReportStatusTrackerProps) {
  // The latest callbacks, without restarting the poll when they change.
  const callbacks = useRef({ onComplete, onError });
  callbacks.current = { onComplete, onError };

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      try {
        const res = await fetch(`/api/reports/${encodeURIComponent(reportId)}`);
        if (stopped) return;
        if (res.ok) {
          const data = (await res.json()) as {
            status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
            url: string | null;
          };
          if (stopped) return;
          if (data.status === "COMPLETED" || data.status === "FAILED") {
            trackReportStatus(reportId, data.status);
            if (data.status === "COMPLETED" && data.url) {
              callbacks.current.onComplete?.(data.url);
            }
            if (data.status === "FAILED") {
              callbacks.current.onError?.("Report generation failed.");
            }
            return;
          }
        }
      } catch {
        // A network blip: try again on the next tick.
      }
      if (!stopped)
        timer = setTimeout(() => void poll(), REPORT_STATUS_POLL_MS);
    };

    timer = setTimeout(() => void poll(), REPORT_STATUS_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [reportId]);

  return null;
}
