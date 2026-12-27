/**
 * SRS 3.1 — Admin jurisdiction CRUD.
 * POST: assign jurisdiction to a Leader user.
 * GET: list jurisdictions (optional userId, termId filters).
 */

import { AuditAction, PrivilegeLevel } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import prisma from "~/lib/prisma";
import { logAuditEvent } from "~/lib/auditLog";
import {
  assignJurisdictionSchema,
  listJurisdictionsQuerySchema,
} from "~/lib/validations/committee";
import { HttpError, readJson } from "~/app/api/lib/routeErrors";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import {
  formatJurisdictionNotFoundMessage,
  jurisdictionExistsInCommitteeList,
} from "~/app/api/lib/committeeValidation";
import { lockUserLevels } from "~/lib/privilegeGrant";

const NOT_A_LEADER_MESSAGE =
  "User must have Leader privilege to receive jurisdiction assignments";

async function postHandler(req: NextRequest, session: PrivilegedSession) {
  const { userId, cityTown, legDistrict, termId } = await readJson(
    req,
    assignJurisdictionSchema,
  );

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, privilegeLevel: true },
  });
  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 400 });
  }
  if (user.privilegeLevel !== PrivilegeLevel.Leader) {
    throw new HttpError(400, NOT_A_LEADER_MESSAGE);
  }

  const term = await prisma.committeeTerm.findUnique({
    where: { id: termId },
    select: { id: true },
  });
  if (!term) {
    return NextResponse.json({ error: "Term not found" }, { status: 400 });
  }

  const legDistrictForDb: number | null = legDistrict ?? null;

  // Prisma findUnique does not support null in composite unique constraints.
  // Use findFirst when legDistrict is null ("all districts").
  const existing =
    legDistrictForDb === null
      ? await prisma.userJurisdiction.findFirst({
          where: { userId, cityTown, legDistrict: null, termId },
        })
      : await prisma.userJurisdiction.findUnique({
          where: {
            userId_cityTown_legDistrict_termId: {
              userId,
              cityTown,
              legDistrict: legDistrictForDb,
              termId,
            },
          },
        });
  if (existing) {
    return NextResponse.json(
      { error: "This jurisdiction is already assigned to the user" },
      { status: 400 },
    );
  }

  const committeeExists = await jurisdictionExistsInCommitteeList({
    cityTown,
    legDistrict: legDistrictForDb,
    termId,
  });
  if (!committeeExists) {
    return NextResponse.json(
      {
        error: formatJurisdictionNotFoundMessage(
          { cityTown, legDistrict: legDistrictForDb },
          "this term",
        ),
      },
      { status: 400 },
    );
  }

  const jurisdiction = await prisma.$transaction(async (tx) => {
    // Checked again under the lock: a revoke may have just removed their access and areas.
    const levels = await lockUserLevels(tx, [userId]);
    if (levels.get(userId) !== PrivilegeLevel.Leader) {
      throw new HttpError(400, NOT_A_LEADER_MESSAGE);
    }
    return tx.userJurisdiction.create({
      data: {
        userId,
        cityTown,
        legDistrict: legDistrictForDb,
        termId,
        createdById: session.user.id,
      },
    });
  });

  const userRole = session.user.privilegeLevel;
  // Fail-open: jurisdiction assignment is reference/config data, not membership compliance state.
  await logAuditEvent(prisma, {
    actor: { userId: session.user.id, userRole },
    action: AuditAction.JURISDICTION_ASSIGNED,
    entity: { type: "UserJurisdiction", id: jurisdiction.id },
    before: null,
    after: {
      userId,
      cityTown,
      legDistrict: legDistrictForDb,
      termId,
    },
  });

  return NextResponse.json({ success: true, jurisdiction }, { status: 201 });
}

async function getHandler(req: NextRequest) {
  const query = {
    userId: req.nextUrl.searchParams.get("userId") ?? undefined,
    termId: req.nextUrl.searchParams.get("termId") ?? undefined,
  };
  const { userId, termId } = listJurisdictionsQuerySchema.parse(query);

  const where: { userId?: string; termId?: string } = {};
  if (userId) where.userId = userId;
  if (termId) where.termId = termId;

  const jurisdictions = await prisma.userJurisdiction.findMany({
    where: Object.keys(where).length > 0 ? where : undefined,
    include: {
      user: { select: { name: true, email: true } },
      term: { select: { label: true } },
    },
    orderBy: [{ userId: "asc" }, { cityTown: "asc" }],
  });

  return NextResponse.json(jurisdictions, { status: 200 });
}

export const POST = withPrivilege(PrivilegeLevel.Admin, postHandler);
export const GET = withPrivilege(PrivilegeLevel.Admin, getHandler);
