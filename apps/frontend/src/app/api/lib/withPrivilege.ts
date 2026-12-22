import type { Session } from "next-auth";
import type { PrivilegeLevel } from "@prisma/client";
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "~/auth";
import { hasPrivilegeFor } from "~/lib/utils";
import { routeErrorResponse } from "~/app/api/lib/routeErrors";

/** Privilege level or "Authenticated" (any valid session, no privilege check). */
export type AuthLevel = PrivilegeLevel | "Authenticated";

type SessionUser = NonNullable<Session["user"]>;

/**
 * Session with user guaranteed to be defined (after withPrivilege guards).
 * `privilegeLevel` is optional: an "Authenticated" route does not check it.
 */
export type SessionWithUser = Omit<Session, "user"> & {
  user: Omit<SessionUser, "privilegeLevel"> & {
    id: string;
    privilegeLevel?: PrivilegeLevel;
  };
};

/**
 * Session on a PrivilegeLevel-gated route: withPrivilege has checked that `privilegeLevel`
 * is present and at least the required level, so handlers (and audit actors) use it as is.
 */
export type PrivilegedSession = Omit<SessionWithUser, "user"> & {
  user: SessionWithUser["user"] & { privilegeLevel: PrivilegeLevel };
};

type RouteHandler<T extends NextRequest, S> = (
  req: T,
  session: S,
  ...contextArgs: unknown[]
) => Promise<NextResponse>;

/**
 * Wraps API route handlers with session and optional privilege checks.
 * Use "Authenticated" for any logged-in user; use a PrivilegeLevel for role gating.
 * Handlers on a PrivilegeLevel-gated route receive a PrivilegedSession (privilegeLevel set);
 * "Authenticated" handlers receive a SessionWithUser (privilegeLevel may be missing).
 * Anything the handler throws becomes a reply through `routeErrorResponse`.
 */
export function withPrivilege<T extends NextRequest = NextRequest>(
  requiredLevel: PrivilegeLevel,
  handler: RouteHandler<T, PrivilegedSession>,
): (req: T, ...contextArgs: unknown[]) => Promise<NextResponse>;
export function withPrivilege<T extends NextRequest = NextRequest>(
  requiredLevel: "Authenticated",
  handler: RouteHandler<T, SessionWithUser>,
): (req: T, ...contextArgs: unknown[]) => Promise<NextResponse>;
export function withPrivilege<T extends NextRequest = NextRequest>(
  requiredLevel: AuthLevel,
  handler:
    | RouteHandler<T, PrivilegedSession>
    | RouteHandler<T, SessionWithUser>,
) {
  return async (req: T, ...contextArgs: unknown[]) => {
    try {
      return await checkAndRun(req, contextArgs);
    } catch (error) {
      return routeErrorResponse(error, req);
    }
  };

  async function checkAndRun(req: T, contextArgs: unknown[]) {
    const session = await auth();

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Please log in" }, { status: 401 });
    }

    if (requiredLevel === "Authenticated") {
      const authenticatedHandler = handler as RouteHandler<T, SessionWithUser>;
      return authenticatedHandler(
        req,
        session as SessionWithUser,
        ...contextArgs,
      );
    }

    if (!session.user.privilegeLevel) {
      return NextResponse.json(
        {
          error: "User missing privilegeLevel",
          ...(session.user.id && { userId: session.user.id }),
          ...("email" in session.user &&
            session.user.email && { email: session.user.email }),
        },
        { status: 500 },
      );
    }

    if (!hasPrivilegeFor(session.user.privilegeLevel, requiredLevel)) {
      return NextResponse.json(
        { error: "User does not have sufficient privilege" },
        { status: 403 },
      );
    }

    const privilegedHandler = handler as RouteHandler<T, PrivilegedSession>;
    return privilegedHandler(req, session as PrivilegedSession, ...contextArgs);
  }
}

/** Thrown by verifiers to indicate an expected auth failure (converted to 401). */
export class BackendAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackendAuthError";
  }
}

/** Returns true only for errors that represent intended authorization failure. */
function isExpectedAuthError(err: unknown): boolean {
  return err instanceof BackendAuthError;
}

/**
 * Wraps API route handlers with a custom verifier (e.g. webhook HMAC).
 * Verifier can return a result to pass to the handler (e.g. raw body); throws or rejects on failure.
 * Throw BackendAuthError in verify for expected auth failures (401); other errors are logged and surfaced as 5xx.
 * Anything the handler throws becomes a reply through `routeErrorResponse`.
 */
export function withBackendCheck<
  T extends NextRequest = NextRequest,
  TResult = void,
>(
  verify: (req: T) => Promise<TResult> | TResult,
  handler: (
    req: T,
    result: TResult,
    ...contextArgs: unknown[]
  ) => Promise<NextResponse>,
) {
  return async (req: T, ...contextArgs: unknown[]) => {
    let result: TResult;
    try {
      result = await Promise.resolve(verify(req));
    } catch (verifyError) {
      const err =
        verifyError instanceof Error
          ? verifyError
          : new Error(String(verifyError));
      console.error(
        "[withBackendCheck] verify failed:",
        err.message,
        err.stack ?? "",
      );
      if (isExpectedAuthError(verifyError)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 },
      );
    }
    try {
      return await handler(req, result, ...contextArgs);
    } catch (handlerError) {
      return routeErrorResponse(handlerError, req);
    }
  };
}

/**
 * Wraps API route handlers that are intentionally public (no auth).
 * Makes "no auth required" explicit at the call site.
 * Handlers can type the optional route context via the second generic (e.g. RouteContext).
 * Anything the handler throws becomes a reply through `routeErrorResponse`.
 */
export function withPublic<T extends NextRequest = NextRequest, C = unknown>(
  handler: (req: T, context?: C) => Promise<NextResponse>,
) {
  return async (req: T, ...contextArgs: unknown[]) => {
    const context = contextArgs[0] as C | undefined;
    try {
      return await handler(req, context);
    } catch (error) {
      return routeErrorResponse(error, req);
    }
  };
}
