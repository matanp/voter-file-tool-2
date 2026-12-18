import { useEffect, useRef } from "react";
import type { ReportJobsStatus } from "~/lib/reportsHub";

/** How often to check: often while a job runs, else for jobs started elsewhere. */
export const POLL_RUNNING_MS = 5000;
export const POLL_IDLE_MS = 30000;

/**
 * Polls GET /api/reports/status (no rows or files, so it's cheap) and calls
 * `onChange` when the user's job signature differs from `signature`: a job
 * started, finished or failed, here or in another tab. Skips while the tab
 * is hidden, and checks at once when it comes back.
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

  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== "visible") return;
      fetch("/api/reports/status")
        .then(async (response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const body = (await response.json()) as ReportJobsStatus;
          if (body.signature !== latest.current.signature) {
            latest.current.onChange();
          }
        })
        .catch((err) => console.error("Error checking report jobs:", err));
    };
    const id = setInterval(check, running ? POLL_RUNNING_MS : POLL_IDLE_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, [running]);
}
