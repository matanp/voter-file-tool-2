import { useCallback, useEffect, useRef, useState } from "react";
import { fetchApi, parseApiResponse } from "~/lib/apiError";
import { RequestTimeoutError } from "~/lib/requestTimeoutError";

export interface ApiQueryOptions<TData = unknown> {
  enabled?: boolean;
  timeout?: number;
  initialData?: TData;
  onSuccess?: (data: TData | null) => void;
  onError?: (error: Error) => void;
  parseResponse?: (rawData: unknown) => TData;
}

export interface ApiQueryResult<TData = unknown> {
  data: TData | null;
  loading: boolean;
  error: string | null;
  refetch: (customEndpoint?: string) => Promise<TData | null>;
}

/**
 * Shared hook for GET API reads with loading/error state and retry via refetch.
 * A failed read rejects with an ApiError (non-2xx reply), a
 * NetworkError or a RequestTimeoutError; show it with `readableErrorMessage`.
 */
export const useApiQuery = <TData = unknown>(
  endpoint: string,
  options?: ApiQueryOptions<TData>,
): ApiQueryResult<TData> => {
  const [data, setData] = useState<TData | null>(
    options?.initialData ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const controllerRef = useRef<AbortController | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refetch = useCallback(
    async (customEndpoint?: string): Promise<TData | null> => {
      const url = customEndpoint ?? endpoint;
      const timeoutMs = optionsRef.current?.timeout ?? 10000;

      // Abort any in-flight request before starting a new one. We abort rather
      // than deduplicating because refetch is typically called after a mutation
      // to reload fresh data — reusing a pre-mutation in-flight request would
      // return stale results.
      controllerRef.current?.abort();
      if (timeoutRef.current != null) {
        clearTimeout(timeoutRef.current);
      }

      const controller = new AbortController();
      controllerRef.current = controller;
      timeoutRef.current = setTimeout(() => {
        controller.abort();
      }, timeoutMs);

      setLoading(true);
      setError(null);

      try {
        const response = await fetchApi(url, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });

        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;

        const rawData = await parseApiResponse(response);
        const result: TData | null =
          rawData === null
            ? null
            : optionsRef.current?.parseResponse
              ? optionsRef.current.parseResponse(rawData)
              : (rawData as TData);

        setData(result);
        optionsRef.current?.onSuccess?.(result);
        return result;
      } catch (err) {
        if (timeoutRef.current != null) {
          clearTimeout(timeoutRef.current);
          timeoutRef.current = null;
        }

        // Superseded by a newer refetch or effect cleanup — ignore stale abort.
        if (
          err instanceof Error &&
          err.name === "AbortError" &&
          controllerRef.current !== controller
        ) {
          return null;
        }

        let errorMessage: string;
        let errorToThrow: Error;

        if (err instanceof Error && err.name === "AbortError") {
          errorToThrow = new RequestTimeoutError();
          errorMessage = errorToThrow.message;
        } else {
          errorMessage =
            err instanceof Error ? err.message : "Unknown error occurred";
          errorToThrow = err instanceof Error ? err : new Error(errorMessage);
        }

        setError(errorMessage);
        optionsRef.current?.onError?.(errorToThrow);
        throw errorToThrow;
      } finally {
        if (controllerRef.current === controller) {
          setLoading(false);
          controllerRef.current = null;
        }
      }
    },
    [endpoint],
  );

  useEffect(() => {
    if (optionsRef.current?.enabled === false) {
      return;
    }

    void refetch().catch(() => undefined);

    return () => {
      controllerRef.current?.abort();
      if (timeoutRef.current != null) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, [refetch]);

  return {
    data,
    loading,
    error,
    refetch,
  };
};
