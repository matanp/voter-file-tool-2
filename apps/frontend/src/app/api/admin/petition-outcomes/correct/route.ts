/** SRS 2.6 — Fixes the votes or date of a recorded petition result without changing who won (Admin-only). */
import { PrivilegeLevel } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import { correctPetitionResult } from "~/app/api/lib/petitionResultRecorder";
import { readJson } from "~/app/api/lib/routeErrors";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { correctPetitionResultSchema } from "~/lib/validations/committee";

async function correctHandler(req: NextRequest, session: PrivilegedSession) {
  const data = await readJson(req, correctPetitionResultSchema);
  await correctPetitionResult(
    { userId: session.user.id, userRole: session.user.privilegeLevel },
    data,
  );
  return NextResponse.json({ message: "Petition result corrected" });
}

export const POST = withPrivilege(PrivilegeLevel.Admin, correctHandler);
