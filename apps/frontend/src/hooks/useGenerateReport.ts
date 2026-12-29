import { useCallback, useRef } from "react";
import {
  useApiMutation,
  type ApiMutationOptions,
  type ApiMutationResult,
} from "~/hooks/useApiMutation";
import { trackReportRequested } from "~/lib/analytics";
import { recheckAfterFailedStart } from "~/lib/reportJobsCheck";

/** The endpoint every report job is requested through. */
export const GENERATE_REPORT_ENDPOINT = "/api/generateReport";

/**
 * POST a report job to /api/generateReport. On success it records
 * `report_requested` in PostHog before calling `options.onSuccess`, so every
 * report form is counted. Use this instead of `useApiMutation` for that
 * endpoint.
 *
 * The time to "ready" counts from `mutate`. A form that does something slow
 * first, such as an upload, calls `markClicked` when the user submits.
 */
export function useGenerateReport<
  TPayload extends { type?: unknown; format?: unknown },
  TData extends { reportId?: string } = { reportId: string },
>(
  options?: ApiMutationOptions<TData, TPayload>,
): ApiMutationResult<TData, TPayload> & { markClicked: () => void } {
  const markedAt = useRef<number | null>(null);
  const clickedAt = useRef(0);
  const mutation = useApiMutation<TData, TPayload>(
    GENERATE_REPORT_ENDPOINT,
    "POST",
    {
      ...options,
      onSuccess: (data, payload) => {
        trackReportRequested(data.reportId, payload, clickedAt.current);
        options?.onSuccess?.(data, payload);
      },
      onError: (error) => {
        // It may have started anyway, or been saved as failed.
        recheckAfterFailedStart(error);
        options?.onError?.(error);
      },
    },
  );
  const { mutate } = mutation;
  const timedMutate = useCallback<typeof mutate>(
    (...args) => {
      clickedAt.current = markedAt.current ?? performance.now();
      markedAt.current = null;
      return mutate(...args);
    },
    [mutate],
  );
  const markClicked = useCallback(() => {
    markedAt.current = performance.now();
  }, []);
  return { ...mutation, mutate: timedMutate, markClicked };
}
