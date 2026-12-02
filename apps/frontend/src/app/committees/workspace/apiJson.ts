/**
 * Reading the committee endpoints' JSON replies: the body (or null when it
 * isn't JSON), the error message they carry, and a validation 422's
 * `fieldErrors` (first message per field).
 */
import {
  fieldErrorsSchema,
  firstFieldMessages,
} from "@voter-file-tool/shared-validators";

export async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

/** The body's `error` (or `message`) string, else `fallback`. */
export function errorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === "object") {
    const { error, message } = body as { error?: unknown; message?: unknown };
    if (typeof error === "string" && error) return error;
    if (typeof message === "string" && message) return message;
  }
  return fallback;
}

/** The body's `fieldErrors`, first message per field; `{}` when absent or malformed. */
export function firstFieldErrors(body: unknown): Partial<Record<string, string>> {
  const raw = body && typeof body === "object" ? (body as { fieldErrors?: unknown }).fieldErrors : undefined;
  const parsed = fieldErrorsSchema.safeParse(raw);
  return parsed.success ? firstFieldMessages(parsed.data) : {};
}
