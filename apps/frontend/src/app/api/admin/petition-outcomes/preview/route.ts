/** SRS 2.6 — Works out a petition result and what recording it would do. Writes nothing (Admin-only). */
import { PrivilegeLevel } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import { previewPetitionResult } from "~/app/api/lib/petitionResultRecorder";
import { readJson } from "~/app/api/lib/routeErrors";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { previewPetitionResultSchema } from "~/lib/validations/committee";

async function previewHandler(req: NextRequest) {
  const data = await readJson(req, previewPetitionResultSchema);
  return NextResponse.json(await previewPetitionResult(data));
}

export const POST = withPrivilege(PrivilegeLevel.Admin, previewHandler);
