import { useState, useCallback, useRef } from "react";
import * as Sentry from "@sentry/nextjs";
import { fetchApi, parseApiResponse } from "~/lib/apiError";
import { RequestTimeoutError } from "~/lib/requestTimeoutError";

export interface ApiMutationOptions<TData = unknown, TPayload = unknown> {
  onSuccess?: (data: TData, payload?: TPayload) => void;
  onError?: (error: Error) => void;
  onFinally?: () => void;
  timeout?: number; // Timeout in milliseconds (default: 10000ms)
}

export interface ApiMutationResult<TData = unknown, TPayload = unknown> {
  mutate: (data?: TPayload, customEndpoint?: string) => Promise<TData>;
  loading: boolean;
  error: string | null;
  data: TData | null;
  reset: () => void;
}

/**
 * Custom hook for handling API mutations (POST, PUT, PATCH, DELETE)
 * Centralizes common patterns for API calls with loading states and error handling.
 * A failed call rejects with an ApiError (non-2xx reply, with the reply's
 * `body`), a NetworkError or a RequestTimeoutError; show it with
 * `readableErrorMessage`. An error thrown by `onSuccess` is reported, not
 * treated as a failed call.
 *
 * @param endpoint - The API endpoint URL
 * @param method - HTTP method (defaults to 'POST')
 * @param options - Optional callbacks for success, error, and finally
 * @returns Object with mutate function, loading state, error state, data, and reset function
 */
export const useApiMutation = <TData = unknown, TPayload = unknown>(
  endpoint: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE" = "POST",
  options?: ApiMutationOptions<TData, TPayload>,
): ApiMutationResult<TData, TPayload> => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<TData | null>(null);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const mutate = useCallback(
    async (payload?: TPayload, customEndpoint?: string): Promise<TData> => {
      setLoading(true);
      setError(null);

      const url = customEndpoint ?? endpoint;
      const timeoutMs = optionsRef.current?.timeout ?? 10000;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort();
      }, timeoutMs);

      try {
        const isFormDataPayload =
          typeof FormData !== "undefined" && payload instanceof FormData;
        const headers: Record<string, string> = { Accept: "application/json" };
        if (payload != null && !isFormDataPayload) {
          headers["Content-Type"] = "application/json";
        }
        const requestBody =
          payload == null
            ? undefined
            : isFormDataPayload
              ? (payload as FormData)
              : JSON.stringify(payload);

        const response = await fetchApi(url, {
          method,
          headers,
          body: requestBody,
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        const result = (await parseApiResponse(response)) as TData;
        setData(result);

        try {
          optionsRef.current?.onSuccess?.(result, payload);
        } catch (callbackError) {
          // The request succeeded, so a bug in the callback must not say it
          // failed: the person would send it again.
          Sentry.captureException(callbackError);
          console.error("onSuccess failed after a successful request", callbackError);
        }
        return result;
      } catch (err) {
        // Clear timeout in case of error
        clearTimeout(timeoutId);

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
        setLoading(false);
        optionsRef.current?.onFinally?.();
      }
    },
    [endpoint, method],
  );

  const reset = useCallback(() => {
    setLoading(false);
    setError(null);
    setData(null);
  }, []);

  return {
    mutate,
    loading,
    error,
    data,
    reset,
  };
};

/**
 * Specialized hook for POST operations
 * @param endpoint - The API endpoint URL
 * @param options - Optional callbacks
 */
export const useApiPost = <TData = unknown, TPayload = unknown>(
  endpoint: string,
  options?: ApiMutationOptions<TData, TPayload>,
) => useApiMutation<TData, TPayload>(endpoint, "POST", options);

/**
 * Specialized hook for DELETE operations
 * @param endpoint - The API endpoint URL
 * @param options - Optional callbacks
 */
export const useApiDelete = <TData = unknown, TPayload = unknown>(
  endpoint: string,
  options?: ApiMutationOptions<TData, TPayload>,
) => useApiMutation<TData, TPayload>(endpoint, "DELETE", options);

/**
 * Specialized hook for PATCH operations
 * @param endpoint - The API endpoint URL
 * @param options - Optional callbacks
 */
export const useApiPatch = <TData = unknown, TPayload = unknown>(
  endpoint: string,
  options?: ApiMutationOptions<TData, TPayload>,
) => useApiMutation<TData, TPayload>(endpoint, "PATCH", options);

/**
 * Specialized hook for PUT operations
 * @param endpoint - The API endpoint URL
 * @param options - Optional callbacks
 */
export const useApiPut = <TData = unknown, TPayload = unknown>(
  endpoint: string,
  options?: ApiMutationOptions<TData, TPayload>,
) => useApiMutation<TData, TPayload>(endpoint, "PUT", options);
