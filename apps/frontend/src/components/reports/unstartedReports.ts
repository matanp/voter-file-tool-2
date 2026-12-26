import type { ScopeReportType } from "@voter-file-tool/shared-validators";
import { createExternalStore, useExternalStore } from "~/lib/externalStore";

/** A report whose request failed, or got no answer, after its form was closed. */
export type UnstartedReport = {
  key: number;
  type: ScopeReportType;
  /** The request timed out, so the server may have started the job after all. */
  mayHaveStarted: boolean;
  /** Why, as a sentence for the user. */
  message: string;
};

const unstarted = createExternalStore<readonly UnstartedReport[]>([]);
let nextKey = 0;

export function addUnstartedReport(report: Omit<UnstartedReport, "key">): void {
  unstarted.set([...unstarted.get(), { ...report, key: nextKey++ }]);
}

export function keepUnstartedReports(
  keep: (report: UnstartedReport) => boolean,
): void {
  const kept = unstarted.get().filter(keep);
  if (kept.length < unstarted.get().length) unstarted.set(kept);
}

export function useUnstartedReports(): readonly UnstartedReport[] {
  return useExternalStore(unstarted);
}
