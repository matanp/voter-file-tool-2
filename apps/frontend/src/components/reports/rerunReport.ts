import { useCallback } from "react";
import { useApiMutation } from "~/hooks/useApiMutation";
import { trackReportRequested } from "~/lib/analytics";
import { readableErrorMessage, RequestTimeoutError } from "~/lib/apiError";
import type { RecentReport } from "~/lib/recentReports";

/**
 * Runs one of the user's failed reports again with its saved options. Rejects
 * if it can't; see `rerunFailureMessage`.
 */
export function useRerunReport(): (
  reportId: string,
  options: NonNullable<RecentReport["rerun"]>,
) => Promise<void> {
  const { mutate } = useApiMutation<{ reportId: string }>("/api/reports");
  return useCallback(
    async (reportId, options) => {
      await mutate(undefined, `/api/reports/${reportId}/rerun`);
      trackReportRequested(reportId, options);
    },
    [mutate],
  );
}

export function rerunFailureMessage(error: unknown): string {
  if (error instanceof RequestTimeoutError) {
    return "The server took too long to answer. The report may still have started, so check for it on the Reports page, under All, before you try again.";
  }
  return readableErrorMessage(error, "Try again in a moment.");
}
