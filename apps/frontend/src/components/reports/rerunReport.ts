import { useCallback } from "react";
import { useApiMutation } from "~/hooks/useApiMutation";
import { trackReportRequested } from "~/lib/analytics";
import { isNoAnswer, readableErrorMessage } from "~/lib/apiError";
import type { RecentReport } from "~/lib/recentReports";
import { recheckAfterFailedStart } from "~/lib/reportJobsCheck";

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
      const clickedAt = performance.now();
      try {
        await mutate(undefined, `/api/reports/${reportId}/rerun`);
      } catch (error) {
        // It may have started anyway, or in another tab.
        recheckAfterFailedStart(error);
        throw error;
      }
      trackReportRequested(reportId, options, clickedAt);
    },
    [mutate],
  );
}

export function rerunFailureMessage(error: unknown): string {
  if (isNoAnswer(error)) {
    return "No answer from the server. The report may still have started, so check for it on the Reports page, under All, before you try again.";
  }
  return readableErrorMessage(error, "Try again in a moment.");
}
