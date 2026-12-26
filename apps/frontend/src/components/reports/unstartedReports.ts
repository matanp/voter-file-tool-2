import type { ScopeReportType } from "@voter-file-tool/shared-validators";
import { ApiError, isNoAnswer } from "~/lib/apiError";
import { createExternalStore, useExternalStore } from "~/lib/externalStore";

/**
 * How a request to start a report failed. After "noAnswer" the server may have
 * started the job after all. After "error" it may have saved the report as
 * failed. After "refused" it saved nothing.
 */
export type StartFailure = "noAnswer" | "error" | "refused";

export function startFailure(error: unknown): StartFailure {
  if (isNoAnswer(error)) return "noAnswer";
  return error instanceof ApiError && error.status < 500 ? "refused" : "error";
}

/** A report whose request failed, or got no answer, after its form was closed. */
export type UnstartedReport = {
  key: number;
  type: ScopeReportType;
  failure: StartFailure;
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
