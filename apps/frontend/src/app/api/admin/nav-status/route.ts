import { NextResponse } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { loadAdminNavStatus } from "~/app/api/lib/adminNavStatus";

async function getHandler() {
  return NextResponse.json(await loadAdminNavStatus());
}

export const GET = withPrivilege(PrivilegeLevel.Admin, getHandler);
