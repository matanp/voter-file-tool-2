import { NextResponse, type NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import { ZodError, type z } from "zod";
import {
  DataIntegrityError,
  NoActiveTermError,
} from "@voter-file-tool/shared-prisma";
import {
  zodFieldErrors,
  type FieldErrors,
} from "@voter-file-tool/shared-validators";

/**
 * Every API error reply has this shape. `error` is a sentence a person can
 * read in a toast. Some routes add fields, such as `fieldErrors` on a 422 or
 * `reasons` on an INELIGIBLE reply.
 */
export type ApiErrorBody = {
  error: string;
  fieldErrors?: FieldErrors;
} & Record<string, unknown>;

/** Reply text for any error the route didn't expect. */
export const INTERNAL_ERROR_MESSAGE = "Internal server error";

/**
 * Throw from a route handler to stop with an error reply. The route wrappers
 * turn it into `{ error: message, ...extra }` with this status.
 */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/** A JSON error reply in the standard shape. */
export function errorJson(
  status: number,
  error: string,
  extra: Record<string, unknown> = {},
): NextResponse<ApiErrorBody> {
  return NextResponse.json({ ...extra, error }, { status });
}

/** A 422 with each failing top-level field's messages. */
export function validationErrorJson(
  error: ZodError,
): NextResponse<ApiErrorBody> {
  const fieldErrors = zodFieldErrors(error);
  return errorJson(
    422,
    "Invalid request data",
    Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {},
  );
}

/**
 * Reads the request body and parses it with `schema`. A body that isn't JSON
 * throws a 400, unless `options.emptyBody` is given: then a missing or
 * unreadable body is parsed as that value. A body that fails the schema throws
 * a ZodError, which the route wrappers answer with a 422 carrying `fieldErrors`.
 */
export async function readJson<Output>(
  req: Request,
  schema: z.ZodType<Output, z.ZodTypeDef, unknown>,
  options: { emptyBody?: unknown } = {},
): Promise<Output> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    if (!("emptyBody" in options)) {
      throw new HttpError(400, "The request body isn't valid JSON");
    }
    body = options.emptyBody;
  }
  return schema.parse(body);
}

/**
 * True for a schema failure from any copy of zod. The built app has two: the
 * frontend imports zod's ESM build, and `shared-validators` (CommonJS) requires
 * its CJS build. A shared schema's error is therefore not an `instanceof` the
 * `ZodError` imported here. Jest loads one copy, so tests don't show this.
 */
export function isZodError(error: unknown): error is ZodError {
  return (
    error instanceof ZodError ||
    (error instanceof Error &&
      error.name === "ZodError" &&
      "issues" in error &&
      Array.isArray(error.issues))
  );
}

/** The Prisma error code (such as "P2002"), or null for any other error. */
export function prismaErrorCode(error: unknown): string | null {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return error.code;
  return null;
}

/**
 * The one place an error thrown from a route handler becomes a reply.
 * - HttpError: its status and message.
 * - ZodError: 422 with `fieldErrors`.
 * - NoActiveTermError: 409.
 * - DataIntegrityError: 409, reported to Sentry.
 * - Prisma P2002 (unique constraint): 409. P2025 (record not found): 404. Both
 *   are logged as warnings.
 * - Anything else: reported to Sentry, then a 500 that doesn't leak the message.
 */
export function routeErrorResponse(
  error: unknown,
  req: Pick<NextRequest, "method" | "url">,
): NextResponse<ApiErrorBody> {
  if (error instanceof HttpError) {
    return errorJson(error.status, error.message, error.extra);
  }
  if (isZodError(error)) {
    return validationErrorJson(error);
  }
  if (error instanceof NoActiveTermError) {
    return errorJson(409, error.message);
  }

  const route = routeLabel(req);
  if (error instanceof DataIntegrityError) {
    Sentry.captureException(error, { tags: { route } });
    console.error(`[${route}]`, error.message);
    return errorJson(409, error.message);
  }

  // A route that expects one of these handles it itself, so leave a trace here.
  const code = prismaErrorCode(error);
  if (code === "P2002" || code === "P2025") {
    const { meta } = error as Prisma.PrismaClientKnownRequestError;
    console.warn(`[${route}] Prisma ${code}`, meta?.target ?? meta?.cause ?? "");
  }
  if (code === "P2002") {
    return errorJson(409, "That record already exists.");
  }
  if (code === "P2025") {
    return errorJson(404, "That record no longer exists.");
  }

  Sentry.captureException(error, { tags: { route } });
  console.error(`[${route}]`, error);
  return errorJson(500, INTERNAL_ERROR_MESSAGE);
}

/**
 * "POST /api/committee/add", for logs and Sentry tags. Path segments with a
 * digit (record ids, invite tokens) become `[id]`, so a tag names the route,
 * not the record, and never carries a token.
 */
export function routeLabel(req: Pick<NextRequest, "method" | "url">): string {
  let path = req.url;
  try {
    path = new URL(req.url).pathname;
  } catch {
    path = String(req.url).split("?")[0] ?? "";
  }
  const pattern = path
    .split("/")
    .map((segment) => (/\d/.test(segment) ? "[id]" : segment))
    .join("/");
  return `${req.method} ${pattern}`;
}
