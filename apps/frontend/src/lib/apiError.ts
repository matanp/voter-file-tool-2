/**
 * Errors from our own API, and the sentence to show a person when a request
 * fails. Toasts call `readableErrorMessage(error)` rather than show
 * `error.message`, which can be a status line, a timeout, a network error, a
 * server code or "Internal server error".
 */

import { RequestTimeoutError } from "~/lib/requestTimeoutError";

export { RequestTimeoutError };

/** The parts of an API error reply (`{ error, ...extra }`) that clients read. */
export type ApiErrorBody = {
  error?: string;
  message?: string;
  reasons?: string[];
  reason?: string;
  fieldErrors?: Record<string, string[]>;
};

/** A reply from our API with a non-2xx status. `message` is the reply's `error`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: ApiErrorBody | undefined,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The request got no reply, or only part of one: offline, a dropped connection, a bad host. */
export class NetworkError extends Error {
  constructor(cause: TypeError) {
    super(cause.message, { cause });
    this.name = "NetworkError";
  }
}

/**
 * True when the request ended without an answer from our API, so the server may
 * still have done what it asked. Our API's own 5xx replies carry an `error`
 * sentence; Vercel's, for a function that crashed or was cut off, don't.
 */
export function isNoAnswer(error: unknown): boolean {
  return (
    error instanceof RequestTimeoutError ||
    error instanceof NetworkError ||
    (error instanceof ApiError &&
      error.status >= 500 &&
      error.body?.error === undefined)
  );
}

/**
 * `fetch`, but a request that can't reach the server rejects with a
 * NetworkError. fetch itself rejects with a TypeError, which looks the same as
 * a bug in our own code.
 */
export async function fetchApi(
  input: string,
  init?: RequestInit,
): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (error instanceof TypeError) throw new NetworkError(error);
    throw error;
  }
}

/**
 * The reply's body as an error body, or undefined when it isn't JSON. Not every
 * reply is from our API: Vercel's own errors are `{ error: { code, message } }`.
 * `error` and `message` are kept only when they are text.
 */
async function readErrorBody(
  response: Response,
): Promise<ApiErrorBody | undefined> {
  try {
    const body = (await response.json()) as unknown;
    if (!body || typeof body !== "object") return undefined;
    const { error, message, ...rest } = body as Record<string, unknown>;
    return {
      ...rest,
      ...(typeof error === "string" ? { error } : {}),
      ...(typeof message === "string" ? { message } : {}),
    };
  } catch {
    return undefined;
  }
}

/**
 * Reads a fetch reply the way useApiQuery and useApiMutation do: throws an
 * ApiError for a non-2xx status, returns the parsed JSON, or null for an
 * empty reply.
 */
export async function parseApiResponse(response: Response): Promise<unknown> {
  if (!response.ok) {
    const body = await readErrorBody(response);
    const message =
      body?.error ??
      body?.message ??
      (response.statusText.trim() ||
        `Request failed with status ${response.status}`);
    throw new ApiError(response.status, message, body);
  }

  const contentType = response.headers.get("content-type");
  if (contentType?.includes("application/json")) {
    try {
      return (await response.json()) as unknown;
    } catch (error) {
      // The connection dropped partway through the reply.
      if (error instanceof TypeError) throw new NetworkError(error);
      throw error;
    }
  }
  if (response.status === 204 || !response.body) {
    return null;
  }
  throw new Error("Expected JSON response but received: " + contentType);
}

/** A server code such as "INELIGIBLE", which isn't meant for people. */
function isCode(text: string): boolean {
  return /^[A-Z0-9_]+$/.test(text);
}

/**
 * The sentence to show a person for a failed request, under a toast title that
 * already says what failed. Our API's 4xx replies carry a readable `error`;
 * a 500, a parse failure or anything unexpected gets `fallback`.
 */
export function readableErrorMessage(
  error: unknown,
  fallback = "Please try again.",
): string {
  if (error instanceof RequestTimeoutError) {
    return "The server took too long to answer. Please try again.";
  }
  if (error instanceof NetworkError) {
    return "Couldn't reach the server. Check your connection and try again.";
  }
  if (!(error instanceof ApiError)) return fallback;

  if (error.status === 401) {
    return "Your session has ended. Sign in again, then retry.";
  }
  if (error.status >= 500) return fallback;

  const firstFieldMessage = Object.values(error.body?.fieldErrors ?? {})
    .flat()
    .find((message) => message.trim() !== "");
  if (firstFieldMessage) return firstFieldMessage;

  // Only the reply's own text: a status line ("Not Found") isn't for people.
  const message = (error.body?.error ?? error.body?.message ?? "").trim();
  if (message === "" || isCode(message) || message === "Invalid request data") {
    return error.status === 403
      ? "You don't have permission to do that."
      : fallback;
  }
  return message;
}
