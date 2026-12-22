/**
 * PATCH /api/committee/updateLtedWeight
 * SRS 1.4 — Update CommitteeList.ltedWeight and recompute seat weights.
 */

import prisma from "~/lib/prisma";
import { type NextRequest, NextResponse } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { HttpError, readJson } from "~/app/api/lib/routeErrors";
import { updateLtedWeightSchema } from "~/lib/validations/committee";
import { recomputeSeatWeights } from "~/app/api/lib/seatUtils";
import type { Session } from "next-auth";

// Sets CommitteeList.ltedWeight and recomputes Seat weights in a single transaction.
async function updateLtedWeightHandler(req: NextRequest, _session: Session) {
  const { committeeListId, ltedWeight } = await readJson(
    req,
    updateLtedWeightSchema,
  );

  // Keep LTED update + seat recompute in one transaction so failures roll back together.
  await prisma.$transaction(async (tx) => {
    const committee = await tx.committeeList.findUnique({
      where: { id: committeeListId },
      select: { id: true },
    });

    if (!committee) {
      throw new HttpError(404, "Committee not found");
    }

    await tx.committeeList.update({
      where: { id: committeeListId },
      data: { ltedWeight },
    });
    await recomputeSeatWeights(committeeListId, { tx });
  });

  return NextResponse.json({ success: true }, { status: 200 });
}

export const PATCH = withPrivilege(PrivilegeLevel.Admin, updateLtedWeightHandler);
