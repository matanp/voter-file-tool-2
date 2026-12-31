"use client";

import { AblyProvider, ChannelProvider, useChannel } from "ably/react";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getAblyClient, isRealtimeEnabled } from "~/lib/ably";
import { noteReportHeard } from "~/lib/analytics";
import {
  fetchReportStatus,
  type ReportStatusResponse,
} from "~/lib/reportStatus";
import { reportStatusChannel } from "~/lib/reportStatusChannel";

/** How often to ask for a report's status when realtime is off or unusable. */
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
 * Calls back once with a report's final status, whichever check finds it.
 * `finish` returns whether the status was final.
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
  const [done, setDone] = useState(false);

  const finish = useCallback(
    ({ status, url, refusal }: ReportStatusResponse): boolean => {
      if (status !== "COMPLETED" && status !== "FAILED") return false;
      if (finished.current) return true;
      finished.current = true;
      noteReportHeard(reportId);
      setDone(true);
      if (status === "COMPLETED") {
        if (url) callbacks.current.onComplete?.(url);
      } else {
        callbacks.current.onError?.(refusal ?? REPORT_FAILED_MESSAGE);
      }
      return true;
    },
    [reportId],
  );
  return { finish, done };
}

type Finish = ReturnType<typeof useReportFinisher>["finish"];

/**
 * For a form that does something with its own report's file, or shows why it
 * failed. The top bar (`ReportStatusMenu`) follows every report.
 *
 * Keyed by report: a form can swap in a new report while a check for the last
 * one is in flight, and that answer mustn't finish the new one.
 */
export function ReportStatusTracker(props: ReportStatusTrackerProps) {
  return <SingleReportTracker key={props.reportId} {...props} />;
}

function SingleReportTracker(props: ReportStatusTrackerProps) {
  const { reportId, onError } = props;
  const userId = useSession().data?.user.id;
  const { finish, done } = useReportFinisher(props);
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
  const stopRealtime = useCallback(() => setRealtime(false), []);

  // A form can keep this mounted after the report finishes. Without the `done`
  // check, a session that ends later would start polling for it again.
  if (realtime === null || done) return null;
  return realtime && userId ? (
    <RealtimeReportStatus
      reportId={reportId}
      channelName={reportStatusChannel(userId, reportId)}
      finish={finish}
      onUnavailable={stopRealtime}
    />
  ) : (
    <ReportStatusPoller reportId={reportId} finish={finish} onError={onError} />
  );
}

interface RealtimeReportStatusProps {
  reportId: string;
  channelName: string;
  finish: Finish;
  /** Realtime can't settle this report, so it has to be polled. */
  onUnavailable: () => void;
}

function RealtimeReportStatus(props: RealtimeReportStatusProps) {
  return (
    <AblyProvider client={getAblyClient()}>
      <ChannelProvider channelName={props.channelName}>
        <ReportStatusSubscriber {...props} />
      </ChannelProvider>
    </AblyProvider>
  );
}

function ReportStatusSubscriber({
  reportId,
  channelName,
  finish,
  onUnavailable,
}: RealtimeReportStatusProps) {
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const check = useCallback(async () => {
    const result = await fetchReportStatus(reportId);
    if (!live.current) return;
    if (result.kind === "status") finish(result.report);
    else onUnavailable();
  }, [reportId, finish, onUnavailable]);

  // A message only says to look: its contents are never used, so a forged one
  // can't hand the user a link or a status.
  const { channel } = useChannel(channelName, () => void check());

  // Ably doesn't replay messages sent before the channel attached. The server
  // saves the report before it publishes, so one check after attaching
  // catches a report that finished before we were listening.
  useEffect(() => {
    let current = true;
    channel.attach().then(
      () => {
        if (current) void check();
      },
      () => {
        if (current) onUnavailable();
      },
    );
    return () => {
      current = false;
    };
  }, [channel, check, onUnavailable]);

  return null;
}

/**
 * Realtime is off (no Ably key, e.g. a local or offline copy) or didn't work:
 * ask the server for the report's status every few seconds until it finishes,
 * it's gone, or the time limit passes.
 */
function ReportStatusPoller({
  reportId,
  finish,
  onError: onErrorProp,
}: Pick<ReportStatusTrackerProps, "reportId" | "onError"> & {
  finish: Finish;
}) {
  const onError = useRef(onErrorProp);
  onError.current = onErrorProp;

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
