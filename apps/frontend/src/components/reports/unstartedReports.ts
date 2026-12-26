import type { ReportType } from "@prisma/client";
import { ApiError, isNoAnswer, readableErrorMessage } from "~/lib/apiError";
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

const NO_ANSWER_MESSAGE =
  "No answer from the server. The report may still have started, so check Reports before you try again.";

/** The heading over a message from `startFailureMessage`, or a failed job's. */
export function reportFailureTitle(message: string): string {
  return message === NO_ANSWER_MESSAGE
    ? "The report may not have started"
    : "Couldn't generate the report";
}

/** What the form tells the user: the server's reason if it gave a readable one. */
export function startFailureMessage(error: unknown, fallback?: string): string {
  if (isNoAnswer(error)) {
    return NO_ANSWER_MESSAGE;
  }
  return readableErrorMessage(error, fallback);
}

/** A report whose request failed, or got no answer, after its form was closed. */
export type UnstartedReport = {
  key: number;
  type: ReportType;
  /** Opens its form again. */
  href: string;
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
