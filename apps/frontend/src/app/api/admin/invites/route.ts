import { type NextRequest, NextResponse } from "next/server";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { PrivilegeLevel } from "@prisma/client";
import { NoActiveTermError } from "@voter-file-tool/shared-prisma";
import { canonicalEmailSchema } from "@voter-file-tool/shared-validators";
import { mailer } from "~/lib/appMailer";
import { deliverInviteEmail } from "~/lib/invites/deliverInviteEmail";
import { getEmailStates } from "~/lib/mailer/emailStates";
import prisma from "~/lib/prisma";
import { randomBytes } from "crypto";
import { z } from "zod";
import type { Session } from "next-auth";
import { inviteJurisdictionSchema } from "~/lib/validations/committee";
import {
  formatJurisdictionNotFoundMessage,
  getActiveTermId,
  jurisdictionExistsInCommitteeList,
} from "~/app/api/lib/committeeValidation";
import {
  HttpError,
  prismaErrorCode,
  readJson,
} from "~/app/api/lib/routeErrors";
import {
  expiredUnusedInviteWhere,
  unusedInviteWhere,
} from "~/lib/invites/validity";

/** Seconds. Covers two slow sends and the minute between them. */
export const maxDuration = 180;

const createInviteSchema = z
  .object({
    email: canonicalEmailSchema,
    privilegeLevel: z
      .nativeEnum(PrivilegeLevel, {
        error: () => ({ message: "Invalid privilege level" }),
      })
      .refine((level) => level !== PrivilegeLevel.Developer, {
        message: "Developer privilege level is not allowed for invites",
      }),
    customMessage: z.string().optional(),
    expiresInDays: z.number().min(1).max(365).optional().default(7),
    // SRS 3.1 — Jurisdiction scope for Leader invites, applied on invite acceptance (lib/applyPendingInvite.ts).
    jurisdictions: z.array(inviteJurisdictionSchema).optional(),
  })
  .superRefine((data, ctx) => {
    const hasJurisdictions = (data.jurisdictions?.length ?? 0) > 0;
    if (data.privilegeLevel === PrivilegeLevel.Leader && !hasJurisdictions) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["jurisdictions"],
        message: "Leader invites require at least one jurisdiction",
      });
    }
    if (data.privilegeLevel !== PrivilegeLevel.Leader && hasJurisdictions) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["jurisdictions"],
        message: "Only Leader invites can include jurisdictions",
      });
    }
  });

const DUPLICATE_INVITE_MESSAGE = "A valid invite already exists for this email";

async function createInviteHandler(req: NextRequest, session: Session) {
  if (!session?.user?.id) {
    return NextResponse.json(
      { error: "User not authenticated" },
      { status: 401 },
    );
  }

  const createdById = session.user.id;

  const parsed = await readJson(req, createInviteSchema);
  const { email, privilegeLevel, customMessage, expiresInDays } = parsed;
  const jurisdictions = parsed.jurisdictions ?? [];

  let activeTermId: string | undefined;
  if (privilegeLevel === PrivilegeLevel.Leader) {
    try {
      activeTermId = await getActiveTermId();
    } catch (error) {
      if (error instanceof NoActiveTermError) {
        throw new HttpError(
          409,
          "Leader invites require an active committee term. Activate a term in Admin > Terms first.",
        );
      }
      throw error;
    }
  }

  // An account whose access was revoked has no grant, and can be invited back.
  const existingGrant = await prisma.privilegedUser.findUnique({
    where: { email },
  });

  if (existingGrant) {
    return NextResponse.json(
      { error: "This person already has access, so they don't need an invite" },
      { status: 400 },
    );
  }

  // Validate and de-duplicate Leader jurisdiction scope before creating the invite.
  // legDistrict undefined ("all districts") is normalized to null so it dedupes correctly.
  const normalizedJurisdictions = jurisdictions.map((j) => ({
    cityTown: j.cityTown,
    legDistrict: j.legDistrict ?? null,
    termId: j.termId,
  }));
  const seen = new Set<string>();
  const dedupedJurisdictions = normalizedJurisdictions.filter((j) => {
    const key = `${j.cityTown}|${j.legDistrict ?? "all"}|${j.termId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Jurisdiction scope is pinned to the active term (the admin UI only offers
  // active-term city/LD options). Reject any jurisdiction targeting another
  // term until per-term scope is supported and validated against committee data.
  if (dedupedJurisdictions.length > 0) {
    // No active term here throws NoActiveTermError, which the wrapper answers with a 409.
    activeTermId ??= await getActiveTermId();
    const offTermId = dedupedJurisdictions
      .map((j) => j.termId)
      .find((id) => id !== activeTermId);
    if (offTermId) {
      return NextResponse.json(
        { error: "Jurisdictions must target the active committee term" },
        { status: 400 },
      );
    }

    for (const j of dedupedJurisdictions) {
      const exists = await jurisdictionExistsInCommitteeList(j);
      if (!exists) {
        return NextResponse.json(
          {
            error: formatJurisdictionNotFoundMessage(j, "active term"),
          },
          { status: 400 },
        );
      }
    }
  }

  // Generate unique token
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + expiresInDays);

  const { invite, emailLogId } = await prisma
    .$transaction(async (tx) => {
      const now = new Date();
      await tx.invite.updateMany({
        where: expiredUnusedInviteWhere(email, now),
        data: { deleted: true, deletedAt: now },
      });

      const existingInvite = await tx.invite.findFirst({
        where: unusedInviteWhere(email, now),
      });

      if (existingInvite) {
        throw new HttpError(400, DUPLICATE_INVITE_MESSAGE);
      }

      const invite = await tx.invite.create({
        data: {
          email,
          token,
          privilegeLevel,
          customMessage,
          expiresAt,
          createdBy: createdById,
          jurisdictions:
            dedupedJurisdictions.length > 0
              ? { create: dedupedJurisdictions }
              : undefined,
        },
      });
      const emailLogId = await mailer.enqueue(tx, {
        to: email,
        template: "invite",
        props: { inviterName: session.user?.name },
        targetId: invite.id,
      });
      return { invite, emailLogId };
    })
    .catch((error: unknown) => {
      if (prismaErrorCode(error) === "P2002") {
        throw new HttpError(400, DUPLICATE_INVITE_MESSAGE);
      }
      throw error;
    });

  return NextResponse.json({
    success: true,
    invite: {
      id: invite.id,
      email: invite.email,
      privilegeLevel: invite.privilegeLevel,
      customMessage: invite.customMessage,
      expiresAt: invite.expiresAt,
    },
    emailState: await deliverInviteEmail(emailLogId),
  });
}

async function getInvitesHandler(_req: NextRequest, _session: Session) {
  const invites = await prisma.invite.findMany({
    where: {
      deleted: false,
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      email: true,
      token: true,
      privilegeLevel: true,
      customMessage: true,
      expiresAt: true,
      usedAt: true,
      createdAt: true,
      createdBy: true,
      jurisdictions: {
        select: {
          id: true,
          cityTown: true,
          legDistrict: true,
          termId: true,
          term: { select: { label: true } },
        },
        orderBy: [{ cityTown: "asc" }, { legDistrict: "asc" }],
      },
    },
  });

  const emailStates = await getEmailStates(
    prisma,
    "invite",
    invites.map(({ id }) => id),
  );

  return NextResponse.json({
    emailsEveryone: mailer.sendsToEveryone,
    invites: invites.map((invite) => ({
      ...invite,
      emailState: emailStates.get(invite.id) ?? null,
    })),
  });
}

async function deleteInviteHandler(req: NextRequest, session: Session) {
  if (!session?.user?.id) {
    return NextResponse.json(
      { error: "User not authenticated" },
      { status: 401 },
    );
  }

  const url = new URL(req.url);
  const inviteId = url.searchParams.get("id");

  if (!inviteId) {
    return NextResponse.json(
      { error: "Invite ID is required" },
      { status: 400 },
    );
  }

  // Check if invite exists
  const invite = await prisma.invite.findUnique({
    where: { id: inviteId },
  });

  if (!invite) {
    return NextResponse.json({ error: "Invite not found" }, { status: 404 });
  }

  await prisma.invite.update({
    where: { id: inviteId },
    data: {
      deleted: true,
      deletedAt: new Date(),
    },
  });

  return NextResponse.json({
    success: true,
    message: "Invite deleted successfully",
  });
}

// POST /api/admin/invites - Create new invite
export const POST = withPrivilege(PrivilegeLevel.Admin, createInviteHandler);

// GET /api/admin/invites - Get all invites
export const GET = withPrivilege(PrivilegeLevel.Admin, getInvitesHandler);

// DELETE /api/admin/invites - Delete invite
export const DELETE = withPrivilege(PrivilegeLevel.Admin, deleteInviteHandler);
