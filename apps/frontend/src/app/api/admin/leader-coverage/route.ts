import { PrivilegeLevel } from "@prisma/client";
import { NextResponse } from "next/server";
import { getActiveTermId } from "~/app/api/lib/committeeValidation";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import {
  buildLeaderCoverage,
  type LeaderCoverageResponse,
} from "~/lib/committees/leaderCoverage";
import { openInviteWhere } from "~/lib/invites/validity";
import prisma from "~/lib/prisma";

async function getHandler() {
  const termId = await getActiveTermId();

  const [areas, assignments, invited] = await Promise.all([
    prisma.committeeList.findMany({
      where: { termId },
      distinct: ["cityTown", "legDistrict"],
      orderBy: [{ cityTown: "asc" }, { legDistrict: "asc" }],
      select: { cityTown: true, legDistrict: true },
    }),
    prisma.userJurisdiction.findMany({
      // An assignment stays behind when its holder's privilege changes.
      where: { termId, user: { privilegeLevel: PrivilegeLevel.Leader } },
      select: {
        cityTown: true,
        legDistrict: true,
        user: { select: { id: true, name: true, email: true } },
      },
    }),
    prisma.inviteJurisdiction.findMany({
      where: {
        termId,
        invite: {
          ...openInviteWhere(),
          privilegeLevel: PrivilegeLevel.Leader,
        },
      },
      select: { cityTown: true, legDistrict: true },
    }),
  ]);

  const body: LeaderCoverageResponse = {
    termId,
    areas: buildLeaderCoverage(areas, assignments, invited),
  };
  return NextResponse.json(body);
}

export const GET = withPrivilege(PrivilegeLevel.Admin, getHandler);
