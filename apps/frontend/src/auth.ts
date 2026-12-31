import * as Sentry from "@sentry/nextjs";
import NextAuth, { type Account, type Profile } from "next-auth";
import Google from "next-auth/providers/google";
import {
  authEmailsEqual,
  canonicalizeAuthEmail,
} from "@voter-file-tool/shared-validators";
import prisma from "~/lib/prisma";
import { lockUserLevels } from "~/lib/privilegeGrant";
import { PrivilegeLevel } from "@prisma/client";
import { findValidUnusedInvite } from "~/lib/applyPendingInvite";
import { toAppSession } from "~/lib/appSession";
import { authAdapter } from "~/lib/authAdapter";
import { SESSION_MAX_AGE, SESSION_UPDATE_AGE } from "~/lib/sessionLimits";

/**
 * A copy of `error` with `email` masked in its message and stack: Prisma can
 * print query arguments in both.
 */
function withoutEmail(error: unknown, email: string): Error {
  const original = error instanceof Error ? error : new Error(String(error));
  const copy = new Error(original.message.replaceAll(email, "[email]"));
  copy.name = original.name;
  copy.stack = original.stack?.replaceAll(email, "[email]");
  return copy;
}

function accessDeniedUrl(email: string): string {
  return `/auth/access-denied?email=${encodeURIComponent(email)}`;
}

/**
 * Whether to accept this Google account: Google says its email was verified, or
 * the account is already connected here. A connected account is identified by
 * Google's id for it, so its email doesn't need to be verified. A verified email
 * can still be one that has since passed to someone else.
 */
async function googleAccountIsTrusted(
  account: Account | null | undefined,
  profile: Profile | undefined,
): Promise<boolean> {
  // Google's documentation shows the flag both as a boolean and as text.
  const emailVerified: unknown = profile?.email_verified;
  if (emailVerified === true || emailVerified === "true") return true;
  if (!account) return false;

  const { provider, providerAccountId } = account;
  const connected = await prisma.account.findUnique({
    where: { provider_providerAccountId: { provider, providerAccountId } },
    select: { userId: true },
  });
  return connected !== null;
}

/**
 * The email this browser is already signed in with while a sign-in runs. Null
 * when signed out, and also when the session can't be read.
 */
async function liveSessionEmail(): Promise<string | null> {
  const session = await auth();
  return session?.user?.email ?? null;
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  adapter: authAdapter,
  session: { maxAge: SESSION_MAX_AGE, updateAge: SESSION_UPDATE_AGE },
  // Seconds. Most visits extend the Session row without renewing the cookie, so the cookie has to
  // outlast it. The row alone decides when a session ends.
  cookies: { sessionToken: { options: { maxAge: 400 * 24 * 60 * 60 } } },
  callbacks: {
    session({ session, user }) {
      return toAppSession({ user, expires: session.expires });
    },
    async signIn({ user, account, profile }) {
      if (!user.email) return false;

      user.email = canonicalizeAuthEmail(user.email);

      // Auth.js links an unknown Google account to whoever is signed in, for
      // good. On a shared computer that can be a different person.
      const signedInAs = await liveSessionEmail();
      if (signedInAs && !authEmailsEqual(signedInAs, user.email)) {
        return "/error?error=SignedInAsSomeoneElse";
      }

      if (!(await googleAccountIsTrusted(account, profile))) {
        return "/error?error=GoogleEmailNotVerified";
      }

      const existingUser = await prisma.user.findUnique({
        where: { email: user.email },
      });

      // If user doesn't exist, check PrivilegedUser first, then invites
      if (!existingUser) {
        const privilegedUser = await prisma.privilegedUser.findUnique({
          where: { email: user.email },
        });

        // Allow sign-in if user is in PrivilegedUser table
        if (privilegedUser) {
          return true;
        }

        // Fall back to invite system
        const validInvite = await findValidUnusedInvite(user.email);

        // Only allow new user creation if they have a valid invite
        if (!validInvite) {
          return accessDeniedUrl(user.email);
        }

        return true;
      }

      // For existing users, sync privilege level from PrivilegedUser table
      try {
        const { email } = user;
        const privileged = await prisma.$transaction(async (tx) => {
          // Locked, so this can't write back a level that a revoke is taking away.
          const levels = await lockUserLevels(tx, [existingUser.id]);
          const grant = await tx.privilegedUser.findUnique({
            where: { email },
          });
          const privilegeLevel =
            grant?.privilegeLevel ?? PrivilegeLevel.ReadAccess;
          if (levels.get(existingUser.id) !== privilegeLevel) {
            await tx.user.update({
              where: { id: existingUser.id },
              data: { privilegeLevel },
            });
          }
          return grant;
        });

        if (!privileged && !(await findValidUnusedInvite(user.email))) {
          return accessDeniedUrl(user.email);
        }

        user.privilegeLevel =
          privileged?.privilegeLevel ?? PrivilegeLevel.ReadAccess;
      } catch (error) {
        // The User row may still hold a level the person has since lost, so
        // letting them in here could give them access they shouldn't have.
        const safeError = withoutEmail(error, user.email);
        // Sentry attaches console output to its events, so log the masked copy.
        console.error("Error updating user privileges:", safeError);
        Sentry.captureException(safeError, {
          tags: { check: "sign-in-privilege-sync" },
        });
        return "/error?error=PrivilegeSyncFailed";
      }

      return true;
    },
  },
  events: {
    async createUser({ user }) {
      if (!user.email || !user.id) return;

      user.email = canonicalizeAuthEmail(user.email);

      try {
        const privilegedUser = await prisma.privilegedUser.findUnique({
          where: { email: user.email },
        });

        if (privilegedUser) {
          await prisma.user.update({
            where: { id: user.id },
            data: {
              privilegeLevel: privilegedUser.privilegeLevel,
            },
          });
          user.privilegeLevel = privilegedUser.privilegeLevel;
        }
      } catch (error) {
        console.error("Error in createUser event:", error);
      }
    },
  },
  pages: {
    error: "/error",
  },
  providers: [Google],
});
