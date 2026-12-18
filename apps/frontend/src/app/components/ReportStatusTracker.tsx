"use client";

import type * as Ably from "ably";
import { AblyProvider, ChannelProvider, useChannel } from "ably/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getAblyClient, isRealtimeEnabled } from "~/lib/ably";
import { trackReportStatus } from "~/lib/analytics";
import {
  fetchReportStatus,
  reportStatusUpdateSchema,
  type ReportStatusUpdate,
} from "~/lib/reportStatus";

/** How often to ask for a report's status when realtime is off. */
export const REPORT_STATUS_POLL_MS = 3000;

/** How long to keep asking before telling the user to check back later. */
export const REPORT_STATUS_POLL_LIMIT_MS = 30 * 60 * 1000;

export const REPORT_FAILED_MESSAGE = "Report generation failed.";
export const REPORT_GONE_MESSAGE = "This report could not be found.";
export const REPORT_STILL_RUNNING_MESSAGE =
  "This report is taking a long time. It will be on the Reports page when it's done.";

interface ReportStatusTrackerProps {
  reportId: string;
  onComplete?: (url: string) => void;
  onError?: (error: string) => void;
}

/**
 * Handles a report's final status once, whichever way it arrives (Ably, the
 * catch-up check, or polling): records it and calls back. Returns whether the
 * update was final.
 */
function useReportFinisher({
  reportId,
  onComplete,
  onError,
}: ReportStatusTrackerProps) {
  // The latest callbacks, without re-subscribing or restarting the poll.
  const callbacks = useRef({ onComplete, onError });
  callbacks.current = { onComplete, onError };
  const finished = useRef(false);

  return useCallback(
    ({ status, url, error }: ReportStatusUpdate): boolean => {
      if (status !== "COMPLETED" && status !== "FAILED") return false;
      if (finished.current) return true;
      finished.current = true;
      trackReportStatus(reportId, status);
      if (status === "COMPLETED") {
        if (url) callbacks.current.onComplete?.(url);
      } else {
        callbacks.current.onError?.(error ?? REPORT_FAILED_MESSAGE);
      }
      return true;
    },
    [reportId],
  );
}

export function ReportStatusTracker(props: ReportStatusTrackerProps) {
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
  return realtime ? (
    <RealtimeReportStatus {...props} />
  ) : (
    <ReportStatusPoller {...props} />
  );
}

function RealtimeReportStatus(props: ReportStatusTrackerProps) {
  const client = getAblyClient();

  // Use a dynamic channel per report
  const channelName = `report-status-${props.reportId}`;

  return (
    <AblyProvider client={client}>
      <ChannelProvider channelName={channelName}>
        <ReportStatusSubscriber {...props} channel={channelName} />
      </ChannelProvider>
    </AblyProvider>
  );
}

function ReportStatusSubscriber({
  channel: channelName,
  ...props
}: ReportStatusTrackerProps & { channel: string }) {
  const finish = useReportFinisher(props);
  const { reportId } = props;

  const { channel } = useChannel(channelName, (message: Ably.Message) => {
    const update = reportStatusUpdateSchema.safeParse(message.data);
    if (update.success) finish(update.data);
  });

  // Ably doesn't replay messages sent before the channel attached. The server
  // saves the report before it publishes, so one check after attaching
  // catches a report that finished before we were listening.
  useEffect(() => {
    let live = true;
    void channel
      .attach()
      .then(() => fetchReportStatus(reportId))
      .then((check) => {
        if (live && check.kind === "status") finish(check.report);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [channel, reportId, finish]);

  return null;
}

/**
 * Realtime is off (no Ably key, e.g. a local or offline copy): ask the server
 * for the report's status every few seconds until it finishes, it's gone, or
 * the time limit passes.
 */
function ReportStatusPoller(props: ReportStatusTrackerProps) {
  const finish = useReportFinisher(props);
  const { reportId } = props;
  const onError = useRef(props.onError);
  onError.current = props.onError;

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = Date.now() + REPORT_STATUS_POLL_LIMIT_MS;

    const poll = async () => {
      const check = await fetchReportStatus(reportId);
      if (stopped) return;
      if (check.kind === "gone") {
        onError.current?.(REPORT_GONE_MESSAGE);
        return;
      }
      // The server keeps no failure text, so a failure gets the generic message.
      if (check.kind === "status" && finish(check.report)) return;
      if (Date.now() >= deadline) {
        onError.current?.(REPORT_STILL_RUNNING_MESSAGE);
        return;
      }
      timer = setTimeout(() => void poll(), REPORT_STATUS_POLL_MS);
    };

    timer = setTimeout(() => void poll(), REPORT_STATUS_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [reportId, finish]);

  return null;
}
