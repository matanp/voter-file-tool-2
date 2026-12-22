/**
 * SRS 3.1 — DELETE a jurisdiction assignment.
 */

import { AuditAction, PrivilegeLevel } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import prisma from "~/lib/prisma";
import { logAuditEvent } from "~/lib/auditLog";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";

type RouteContext = { params?: Promise<{ id: string }> };

async function deleteHandler(
  _req: NextRequest,
  session: PrivilegedSession,
  ...contextArgs: unknown[]
) {
  const context = contextArgs[0] as RouteContext | undefined;
  const params = context?.params;
  if (!params) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const { id } = await params;

  const jurisdiction = await prisma.userJurisdiction.findUnique({
    where: { id },
  });
  if (!jurisdiction) {
    return NextResponse.json(
      { error: "Jurisdiction not found" },
      { status: 404 },
    );
  }

  await prisma.userJurisdiction.delete({ where: { id } });

  const userRole = session.user.privilegeLevel;
  // Fail-open: jurisdiction assignment is reference/config data, not membership compliance state.
  await logAuditEvent(prisma, {
    actor: { userId: session.user.id, userRole },
    action: AuditAction.JURISDICTION_REMOVED,
    entity: { type: "UserJurisdiction", id },
    before: {
      userId: jurisdiction.userId,
      cityTown: jurisdiction.cityTown,
      legDistrict: jurisdiction.legDistrict,
      termId: jurisdiction.termId,
    },
    after: null,
  });

  return NextResponse.json({ success: true }, { status: 200 });
}

export const DELETE = withPrivilege(PrivilegeLevel.Admin, deleteHandler);
