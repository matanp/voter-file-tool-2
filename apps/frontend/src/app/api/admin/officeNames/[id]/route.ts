import { NextResponse, type NextRequest } from "next/server";
import prisma from "~/lib/prisma";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { PrivilegeLevel } from "@prisma/client";
import { logAuditEvent } from "~/lib/auditLog";

type RouteContext = { params?: Promise<{ id: string }> };

async function deleteOfficeNameHandler(
  _req: NextRequest,
  session: PrivilegedSession,
  ...contextArgs: unknown[]
) {
  const context = contextArgs[0] as RouteContext | undefined;
  const params = context?.params;
  if (!params) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const { id: idString } = await params;
  const id = parseInt(idString, 10);

  if (isNaN(id)) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  try {
    const deleted = await prisma.officeName.delete({ where: { id } });

    // Fail-open, matching the create and bulk routes: election-config edits are
    // reference/config telemetry, not membership state, so a failed audit write must
    // not turn a successful delete into a 500.
    await logAuditEvent(prisma, {
      actor: { userId: session.user.id, userRole: session.user.privilegeLevel },
      action: "OFFICE_NAME_DELETED",
      entity: { type: "OfficeName", id: String(deleted.id) },
      before: { id: deleted.id, officeName: deleted.officeName },
      after: null,
    });
    return NextResponse.json({ id, message: "Election Office deleted" });
  } catch (error) {
    console.error("Error deleting office name:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

export const DELETE = withPrivilege(
  PrivilegeLevel.Admin,
  deleteOfficeNameHandler,
);
