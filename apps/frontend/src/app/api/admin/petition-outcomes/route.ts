/** SRS 2.6 — A committee's members and its recorded petition result (Admin-only). */
import { PrivilegeLevel } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import { readPetitionResult } from "~/app/api/lib/petitionResultRecorder";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { petitionResultQuerySchema } from "~/lib/validations/committee";

async function getPetitionResult(req: NextRequest) {
  const { committeeListId } = petitionResultQuerySchema.parse(
    Object.fromEntries(new URL(req.url).searchParams),
  );
  return NextResponse.json(await readPetitionResult(committeeListId));
}

export const GET = withPrivilege(PrivilegeLevel.Admin, getPetitionResult);
