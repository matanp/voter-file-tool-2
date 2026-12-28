import { type NextRequest, NextResponse } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import { HttpError } from "~/app/api/lib/routeErrors";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { mailer } from "~/lib/appMailer";
import { deliverInviteEmail } from "~/lib/invites/deliverInviteEmail";
import { openInviteWhere } from "~/lib/invites/validity";
import prisma from "~/lib/prisma";

/** Seconds. Covers two slow sends and the minute between them. */
export const maxDuration = 180;

type RouteContext = { params?: Promise<{ id: string }> };

async function resendInviteEmailHandler(
  _req: NextRequest,
  _session: PrivilegedSession,
  ...contextArgs: unknown[]
) {
  const params = (contextArgs[0] as RouteContext | undefined)?.params;
  if (!params) throw new HttpError(404, "Invite not found");
  const { id } = await params;

  const invite = await prisma.invite.findFirst({
    where: { id, ...openInviteWhere() },
    select: { id: true },
  });
  if (!invite) {
    throw new HttpError(
      409,
      "This invite was used or deleted, or has expired.",
    );
  }

  const emailLogId = await mailer.requeue("invite", invite.id);
  if (!emailLogId) {
    throw new HttpError(
      409,
      "Only an email that failed can be resent. Reload to see where this one stands.",
    );
  }
  return NextResponse.json({
    emailState: await deliverInviteEmail(emailLogId),
  });
}

/** POST /api/admin/invites/[id]/resend - Send a failed invite email again */
export const POST = withPrivilege(
  PrivilegeLevel.Admin,
  resendInviteEmailHandler,
);
