/** SRS 2.6 — Records a committee's petition result, once an Admin has checked its preview (Admin-only). */
import { PrivilegeLevel } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import { recordPetitionResult } from "~/app/api/lib/petitionResultRecorder";
import { readJson } from "~/app/api/lib/routeErrors";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { recordPetitionResultSchema } from "~/lib/validations/committee";

async function recordHandler(req: NextRequest, session: PrivilegedSession) {
  const data = await readJson(req, recordPetitionResultSchema);
  await recordPetitionResult(
    { userId: session.user.id, userRole: session.user.privilegeLevel },
    data,
  );
  return NextResponse.json({ message: "Petition result recorded" });
}

export const POST = withPrivilege(PrivilegeLevel.Admin, recordHandler);
