import type { PrivilegeLevel } from "@prisma/client";
import type { Session } from "next-auth";
import { canonicalizeAuthEmail } from "@voter-file-tool/shared-validators";

type SessionUserRow = {
  id: string;
  name?: string | null;
  email?: string | null;
  image?: string | null;
  privilegeLevel: PrivilegeLevel;
};

/**
 * The session the app hands out, from the session callback in `~/auth`.
 *
 * With database sessions, Auth.js passes the callback the whole Session row
 * (including `sessionToken`) and the whole User row. Whatever the callback
 * returns goes to the browser from `/api/auth/session` and, through the root
 * layout's `SessionProvider`, into every page's HTML. So build it from only
 * the fields the app reads, and never spread a row into it.
 */
export function toAppSession({
  user,
  expires,
}: {
  user: SessionUserRow;
  expires: Date | string;
}): Session {
  return {
    user: {
      id: user.id,
      name: user.name ?? null,
      email: user.email ? canonicalizeAuthEmail(user.email) : null,
      image: user.image ?? null,
      privilegeLevel: user.privilegeLevel,
    },
    privilegeLevel: user.privilegeLevel,
    expires: typeof expires === "string" ? expires : expires.toISOString(),
  };
}
