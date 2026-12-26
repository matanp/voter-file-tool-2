import {
  AuditAction,
  type Invite,
  type Prisma,
  PrivilegeLevel,
} from "@prisma/client";
import { canonicalizeAuthEmail } from "@voter-file-tool/shared-validators";
import { HttpError } from "~/app/api/lib/routeErrors";
import {
  type AuditActor,
  logAuditEventOrThrow,
  logAuditEventsOrThrow,
} from "~/lib/auditLog";
import { openInviteWhere } from "~/lib/invites/validity";
import prisma from "~/lib/prisma";
import { hasPrivilegeFor } from "~/lib/utils";

/** Throws a 403 unless `authority` may move someone from `current` to `next` (null = no grant). */
function assertMayChangePrivilege(
  authority: PrivilegeLevel,
  current: PrivilegeLevel,
  next: PrivilegeLevel | null,
): void {
  const lowersAdmin =
    hasPrivilegeFor(current, PrivilegeLevel.Admin) &&
    (next === null || !hasPrivilegeFor(next, current));
  if (lowersAdmin && authority !== PrivilegeLevel.Developer) {
    throw new HttpError(
      403,
      "Only a Developer can remove or lower an Admin's access",
    );
  }
}

/**
 * Locks these User rows and reads their levels, by id. Always locks in the same order, so two
 * callers locking the same people can't deadlock. NO KEY, because a plain FOR UPDATE also blocks
 * inserts that refer to these people, which can deadlock with a caller that locked only one.
 */
export async function lockUserLevels(
  tx: Prisma.TransactionClient,
  ids: string[],
): Promise<Map<string, PrivilegeLevel>> {
  const rows = await tx.$queryRaw<
    Array<{ id: string; privilegeLevel: PrivilegeLevel }>
  >`SELECT "id", "privilegeLevel" FROM "User"
    WHERE "id" = ANY(${ids}) ORDER BY "id" FOR NO KEY UPDATE`;
  return new Map(rows.map((row) => [row.id, row.privilegeLevel]));
}

type GrantChange = {
  /** The level of whoever is making the change. */
  authority: PrivilegeLevel;
  userId: string;
  email: string;
  /** Null removes the grant. */
  privilegeLevel: PrivilegeLevel | null;
};

/**
 * The one write that changes an account's privilege. Sessions read `User.privilegeLevel` and
 * sign-in copies `PrivilegedUser` over it, so writing only one of them is late or gets undone.
 * Returns the grant they held before, or null.
 */
export async function setPrivilegeGrant(
  tx: Prisma.TransactionClient,
  { authority, userId, email: rawEmail, privilegeLevel }: GrantChange,
): Promise<PrivilegeLevel | null> {
  const email = canonicalizeAuthEmail(rawEmail);
  const userLevel = (await lockUserLevels(tx, [userId])).get(userId);
  const grant = await tx.privilegedUser.findUnique({ where: { email } });
  const previous = grant?.privilegeLevel ?? null;
  // The two can differ after a change made in SQL. Either one being Admin protects the person.
  for (const current of [userLevel, previous]) {
    if (current) assertMayChangePrivilege(authority, current, privilegeLevel);
  }

  await tx.user.update({
    where: { id: userId },
    data: { privilegeLevel: privilegeLevel ?? PrivilegeLevel.ReadAccess },
  });

  if (privilegeLevel === null) {
    await tx.privilegedUser.deleteMany({ where: { email } });
    return previous;
  }
  await tx.privilegedUser.upsert({
    where: { email },
    create: { email, privilegeLevel },
    update: { privilegeLevel },
  });
  return previous;
}

export type RevokeAccessResult = {
  /** Invites this person sent that can still be used. Revoking leaves them alone. */
  openInvitesSent: Array<Pick<Invite, "id" | "email" | "privilegeLevel">>;
};

/**
 * Takes away everything that lets a person in: their grant, sessions, jurisdictions and the unused
 * invites sent to them. Their account stays, because reports and audit rows point to it.
 */
export async function revokeAccess(
  actorId: string,
  userId: string,
): Promise<RevokeAccessResult> {
  if (actorId === userId) {
    throw new HttpError(409, "You can't revoke your own access");
  }

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    if (!user) throw new HttpError(404, "User not found");
    const email = canonicalizeAuthEmail(user.email);

    // Before the User lock, in the order accepting an invite takes them, or the two can deadlock.
    const { count: invitesCancelled } = await tx.invite.updateMany({
      where: { email, usedAt: null, deleted: false },
      data: { deleted: true, deletedAt: new Date() },
    });

    // Both, or two Developers revoking each other at once would both succeed.
    const levels = await lockUserLevels(tx, [actorId, userId]);
    const actorLevel = levels.get(actorId);
    if (!actorLevel || !hasPrivilegeFor(actorLevel, PrivilegeLevel.Admin)) {
      throw new HttpError(403, "User does not have sufficient privilege");
    }

    const previous = await setPrivilegeGrant(tx, {
      authority: actorLevel,
      userId,
      email,
      privilegeLevel: null,
    });
    const { count: sessionsEnded } = await tx.session.deleteMany({
      where: { userId },
    });
    const actor = { userId: actorId, userRole: actorLevel };
    const jurisdictionsRemoved = await removeJurisdictions(
      tx,
      actor,
      userId,
      "access_revoked",
    );

    if (
      previous === null &&
      invitesCancelled + sessionsEnded + jurisdictionsRemoved === 0
    ) {
      throw new HttpError(409, "This person already has no access");
    }

    await logAuditEventOrThrow(tx, {
      actor,
      action: AuditAction.PRIVILEGE_CHANGED,
      entity: { type: "User", id: userId },
      before: { privilegeLevel: previous },
      after: { privilegeLevel: null },
      metadata: {
        email,
        sessionsEnded,
        invitesCancelled,
        jurisdictionsRemoved,
      },
    });

    const openInvitesSent = await tx.invite.findMany({
      where: { createdBy: userId, ...openInviteWhere() },
      select: { id: true, email: true, privilegeLevel: true },
      orderBy: { createdAt: "desc" },
    });
    return { openInvitesSent };
  });
}

/** Removes every area a person holds, in all terms, with an audit row each. */
export async function removeJurisdictions(
  tx: Prisma.TransactionClient,
  actor: AuditActor,
  userId: string,
  source: string,
): Promise<number> {
  const rows = await tx.userJurisdiction.findMany({ where: { userId } });
  await tx.userJurisdiction.deleteMany({
    where: { id: { in: rows.map(({ id }) => id) } },
  });
  await logAuditEventsOrThrow(
    tx,
    rows.map(({ id, cityTown, legDistrict, termId }) => ({
      actor,
      action: AuditAction.JURISDICTION_REMOVED,
      entity: { type: "UserJurisdiction", id },
      before: { userId, cityTown, legDistrict, termId },
      after: null,
      metadata: { source },
    })),
  );
  return rows.length;
}
