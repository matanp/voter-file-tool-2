import { PrivilegeLevel } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import { HttpError } from "~/app/api/lib/routeErrors";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { revokeAccess } from "~/lib/privilegeGrant";

type RouteContext = { params?: Promise<{ id: string }> };

async function revokeAccessHandler(
  _req: NextRequest,
  session: PrivilegedSession,
  ...contextArgs: unknown[]
) {
  const params = await (contextArgs[0] as RouteContext | undefined)?.params;
  if (!params) throw new HttpError(404, "Not found");
  return NextResponse.json(await revokeAccess(session.user.id, params.id));
}

export const DELETE = withPrivilege(PrivilegeLevel.Admin, revokeAccessHandler);
