/** SRS 2.6 — Undoes a recorded petition result so it can be entered again (Admin-only). */
import { PrivilegeLevel } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import { reopenPetitionResult } from "~/app/api/lib/petitionResultRecorder";
import { readJson } from "~/app/api/lib/routeErrors";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { reopenPetitionResultSchema } from "~/lib/validations/committee";

async function reopenHandler(req: NextRequest, session: PrivilegedSession) {
  const data = await readJson(req, reopenPetitionResultSchema);
  await reopenPetitionResult(
    { userId: session.user.id, userRole: session.user.privilegeLevel },
    data,
  );
  return NextResponse.json({ message: "Petition result reopened" });
}

export const POST = withPrivilege(PrivilegeLevel.Admin, reopenHandler);
