/**
 * SRS 3.7 — DELETE single LTED Crosswalk entry.
 */

import { PrivilegeLevel } from "@prisma/client";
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

  const existing = await prisma.ltedDistrictCrosswalk.findUnique({
    where: { id },
  });
  if (!existing) {
    return NextResponse.json({ error: "Crosswalk entry not found" }, { status: 404 });
  }

  await prisma.ltedDistrictCrosswalk.delete({
    where: { id },
  });

  // Fail-open: crosswalk delete is reference/config data, not membership compliance state.
  await logAuditEvent(prisma, {
    actor: { userId: session.user.id, userRole: session.user.privilegeLevel },
    action: "DISCREPANCY_RESOLVED",
    entity: { type: "LtedDistrictCrosswalk", id: id },
    before: {
      cityTown: existing.cityTown,
      legDistrict: existing.legDistrict,
      electionDistrict: existing.electionDistrict,
    },
    after: null,
    metadata: { actionType: "crosswalk_delete" },
  });

  return NextResponse.json({ success: true }, { status: 200 });
}

export const DELETE = withPrivilege(PrivilegeLevel.Admin, deleteHandler);
