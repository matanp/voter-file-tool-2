import { NextResponse, type NextRequest } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { HttpError } from "~/app/api/lib/routeErrors";
import { logAuditEvent } from "~/lib/auditLog";
import prisma from "~/lib/prisma";

type RouteContext = { params: Promise<{ id: string }> };

async function deleteValueAliasHandler(
  _req: NextRequest,
  session: PrivilegedSession,
  ...contextArgs: unknown[]
) {
  const { id: idString } = await (contextArgs[0] as RouteContext).params;
  if (!/^\d{1,9}$/.test(idString)) {
    throw new HttpError(400, "Invalid ID");
  }

  const deleted = await prisma.voterValueAlias.delete({
    where: { id: Number(idString) },
  });

  await logAuditEvent(prisma, {
    actor: { userId: session.user.id, userRole: session.user.privilegeLevel },
    action: "VALUE_ALIAS_DELETED",
    entity: { type: "VoterValueAlias", id: String(deleted.id) },
    before: {
      field: deleted.field,
      variant: deleted.variant,
      preferred: deleted.preferred,
    },
    after: null,
  });

  return NextResponse.json({ id: deleted.id });
}

export const DELETE = withPrivilege(
  PrivilegeLevel.Admin,
  deleteValueAliasHandler,
);
