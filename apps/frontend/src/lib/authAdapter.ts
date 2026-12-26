import { PrismaAdapter } from "@auth/prisma-adapter";
import { type Prisma, PrivilegeLevel } from "@prisma/client";
import { canonicalizeAuthEmail } from "@voter-file-tool/shared-validators";
import { unusedInviteWhere } from "~/lib/invites/validity";
import prisma from "~/lib/prisma";
import { lockUserLevels } from "~/lib/privilegeGrant";

type AuthAdapter = ReturnType<typeof PrismaAdapter>;

/** Seconds a session lasts without a visit. */
export const SESSION_MAX_AGE = 7 * 24 * 60 * 60;
/** Seconds between extensions of a session that is in use. */
export const SESSION_UPDATE_AGE = 60 * 60;

/** Whether someone may be signed in: they hold a grant, or a valid invite to redeem. */
async function maySignIn(
  client: Prisma.TransactionClient,
  rawEmail: string,
): Promise<boolean> {
  const email = canonicalizeAuthEmail(rawEmail);
  return (
    (await client.privilegedUser.findUnique({ where: { email } })) !== null ||
    (await client.invite.findFirst({ where: unusedInviteWhere(email) })) !==
      null
  );
}

export const authAdapter: AuthAdapter = {
  ...PrismaAdapter(prisma),

  // Access can be revoked after the signIn callback's check. This one holds the User lock that a
  // revoke takes, so the revoke either is seen here or deletes the new session.
  createSession: (session) =>
    prisma.$transaction(async (tx) => {
      await lockUserLevels(tx, [session.userId]);
      const user = await tx.user.findUniqueOrThrow({
        where: { id: session.userId },
      });
      if (!(await maySignIn(tx, user.email))) {
        throw new Error("Access was revoked during the sign-in");
      }
      return tx.session.create({ data: session });
    }),

  async getSessionAndUser(sessionToken) {
    const found = await prisma.session.findUnique({
      where: { sessionToken },
      include: { user: true },
    });
    if (!found) return null;
    const { user, ...session } = found;
    const lastExtended = session.updatedAt.getTime();

    // An invitee who never redeemed holds no grant, only ReadAccess, and their invite can lapse.
    if (
      user.privilegeLevel === PrivilegeLevel.ReadAccess &&
      lastExtended + SESSION_UPDATE_AGE * 1000 <= Date.now() &&
      !(await maySignIn(prisma, user.email))
    ) {
      await prisma.session.deleteMany({ where: { sessionToken } });
      return null;
    }

    // Auth.js never shortens a session that was given a longer life than SESSION_MAX_AGE.
    const expires = new Date(
      Math.min(
        session.expires.getTime(),
        lastExtended + SESSION_MAX_AGE * 1000,
      ),
    );
    return { user, session: { ...session, expires } };
  },
};
