import type { ReportJobsStatus } from "~/lib/recentReports";

type Listener = (status: ReportJobsStatus) => void;

const listeners = new Set<Listener>();
let lastSent = 0;
let lastHeard = 0;

/** Calls `listener` with every answer to `checkReportJobs`, whoever asked. */
export function onReportJobsStatus(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Asks for the user's report jobs and tells every listener. Does nothing
 * without one. An answer that arrives after a newer one is dropped.
 */
export async function checkReportJobs(): Promise<void> {
  if (listeners.size === 0) return;
  const sent = ++lastSent;
  try {
    const response = await fetch("/api/reports/status");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const status = (await response.json()) as ReportJobsStatus;
    if (sent < lastHeard) return;
    lastHeard = sent;
    listeners.forEach((listener) => listener(status));
  } catch (err) {
    console.error("Error checking report jobs:", err);
  }
}

/**
 * `checkReportJobs` for when a job was just started or changed: also drops the
 * answers still on their way, which may be from before the change.
 */
export function recheckReportJobs(): Promise<void> {
  lastHeard = lastSent + 1;
  return checkReportJobs();
}
