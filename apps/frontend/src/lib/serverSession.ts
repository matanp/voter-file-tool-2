import { cache } from "react";
import { auth } from "~/auth";

/**
 * The signed-in session for Server Components, looked up once per request.
 *
 * The root layout and most pages both need the session, and each `auth()`
 * call is a database lookup. React's `cache` shares one lookup across a
 * single server render. Route handlers and server actions are separate
 * requests, so they keep calling `auth()` (via `withPrivilege`).
 */
export const getServerSession = cache(() => auth());
