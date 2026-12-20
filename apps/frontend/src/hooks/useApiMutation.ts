import { useState, useCallback, useRef } from "react";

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
 * Centralizes common patterns for API calls with loading states and error handling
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

        const response = await fetch(url, {
          method,
          headers,
          body: requestBody,
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
          let errorMessage = `Request failed with status ${response.status}`;
          let errorBody: {
            error?: string;
            message?: string;
            reasons?: string[];
            reason?: string;
          } | undefined;

          try {
            errorBody = (await response.json()) as {
              error?: string;
              message?: string;
              reasons?: string[];
              reason?: string;
            };
            errorMessage =
              errorBody.error ?? errorBody.message ?? errorMessage;
          } catch {
            // If response is not JSON, use the status text
            errorMessage = response.statusText.trim() || errorMessage;
          }

          const err = new Error(errorMessage) as Error & {
            apiErrorBody?: { error?: string; reasons?: string[]; reason?: string };
          };
          if (errorBody) {
            err.apiErrorBody = {
              error: errorBody.error,
              reasons: errorBody.reasons,
              reason: errorBody.reason,
            };
          }
          throw err;
        }

        let result: TData;
        const contentType = response.headers.get("content-type");
        if (contentType?.includes("application/json")) {
          result = (await response.json()) as TData;
        } else if (response.status === 204 || !response.body) {
          // Handle empty responses (e.g., 204 No Content)
          result = null as TData;
        } else {
          throw new Error(
            "Expected JSON response but received: " + contentType,
          );
        }
        setData(result);

        optionsRef.current?.onSuccess?.(result, payload);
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
