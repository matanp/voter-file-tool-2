import { NextResponse, type NextRequest } from "next/server";

/**
 * Drops the cookies and Referer from telemetry requests. `/ingest` (PostHog)
 * and `/monitoring` (Sentry) are rewrites to another company's servers, and a
 * rewrite passes the browser's same-origin headers along: the session cookie,
 * and invite links in Auth.js's callback-url cookie and the Referer.
 */
export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  headers.delete("referer");
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/ingest/:path*", "/monitoring/:path*"],
};
