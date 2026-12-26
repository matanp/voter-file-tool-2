import { useEffect, useRef } from "react";
import { checkReportJobs, onReportJobsStatus } from "~/lib/reportJobsCheck";

/** How often to check: often while a job runs, else for jobs started elsewhere. */
export const POLL_RUNNING_MS = 5000;
export const POLL_IDLE_MS = 30000;

/**
 * Checks the user's report jobs every `intervalMs`, or never when it's null.
 * Skips while the tab is hidden, and checks at once when it comes back.
 * The answers go to `onReportJobsStatus`.
 */
export function useReportJobsTimer(intervalMs: number | null): void {
  useEffect(() => {
    if (intervalMs === null) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void checkReportJobs();
    }, intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
}

/** Checks the user's report jobs whenever the tab comes back into view. */
export function useReportJobsOnReturn(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    const check = () => {
      if (document.visibilityState === "visible") void checkReportJobs();
    };
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [enabled]);
}

/**
 * Keeps checking the user's report jobs and calls `onChange` when their
 * signature differs from `signature`: a job started, finished or failed, here
 * or in another tab.
 */
export function useReportJobsPoll({
  signature,
  running,
  onChange,
}: {
  /** `ReportJobsStatus.signature` of the data on screen. */
  signature: string;
  /** Whether a job is running, for the faster interval. */
  running: boolean;
  onChange: () => void;
}): void {
  const latest = useRef({ signature, onChange });
  latest.current = { signature, onChange };

  useEffect(
    () =>
      onReportJobsStatus((status) => {
        if (status.signature !== latest.current.signature) {
          latest.current.onChange();
        }
      }),
    [],
  );
  useReportJobsTimer(running ? POLL_RUNNING_MS : POLL_IDLE_MS);
  useReportJobsOnReturn();
}
