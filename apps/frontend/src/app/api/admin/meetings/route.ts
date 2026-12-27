/**
 * SRS 2.4 — Meeting Record CRUD.
 * POST: create a new MeetingRecord.
 * GET:  list meetings with membership counts.
 */

import { PrivilegeLevel, MeetingType } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import {
  calendarDateFromDb,
  calendarDateToDb,
} from "@voter-file-tool/shared-validators";
import prisma from "~/lib/prisma";
import { logAuditEvent } from "~/lib/auditLog";
import { createMeetingSchema } from "~/lib/validations/committee";
import { readJson } from "~/app/api/lib/routeErrors";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";

// ── POST /api/admin/meetings ────────────────────────────────────────────────

async function createMeetingHandler(
  req: NextRequest,
  session: PrivilegedSession,
) {
  const { meetingDate, meetingType, notes } = await readJson(
    req,
    createMeetingSchema,
  );
  const userId = session.user.id;
  const userRole = session.user.privilegeLevel;

  const meeting = await prisma.meetingRecord.create({
    data: {
      meetingDate: calendarDateToDb(meetingDate),
      meetingType: meetingType ?? MeetingType.EXECUTIVE_COMMITTEE,
      notes: notes ?? null,
      createdById: userId,
    },
  });

  // Fail-open: meeting records are operational logs, not membership compliance state.
  await logAuditEvent(prisma, {
    actor: { userId, userRole },
    action: "MEETING_CREATED",
    entity: { type: "MeetingRecord", id: meeting.id },
    before: null,
    after: {
      meetingDate: calendarDateFromDb(meeting.meetingDate),
      meetingType: meeting.meetingType,
      notes: meeting.notes,
    },
  });

  return NextResponse.json(
    {
      meeting: {
        id: meeting.id,
        meetingDate: calendarDateFromDb(meeting.meetingDate),
        meetingType: meeting.meetingType,
        notes: meeting.notes,
      },
    },
    { status: 201 },
  );
}

export const POST = withPrivilege(PrivilegeLevel.Admin, createMeetingHandler);

// ── GET /api/admin/meetings ─────────────────────────────────────────────────

async function listMeetingsHandler(
  req: NextRequest,
  _session: PrivilegedSession,
) {
  const { searchParams } = new URL(req.url);
  const page = Math.max(1, Number(searchParams.get("page") ?? "1"));
  const limit = Math.min(
    100,
    Math.max(1, Number(searchParams.get("limit") ?? "20")),
  );
  const offset = (page - 1) * limit;

  const [meetings, total] = await Promise.all([
    prisma.meetingRecord.findMany({
      orderBy: { meetingDate: "desc" },
      skip: offset,
      take: limit,
      include: {
        _count: {
          select: { memberships: true },
        },
        createdBy: { select: { name: true, email: true } },
      },
    }),
    prisma.meetingRecord.count(),
  ]);

  return NextResponse.json({
    meetings: meetings.map((m) => ({
      id: m.id,
      meetingDate: calendarDateFromDb(m.meetingDate),
      meetingType: m.meetingType,
      notes: m.notes,
      createdBy: m.createdBy,
      createdAt: m.createdAt.toISOString(),
      membershipCount: m._count.memberships,
    })),
    total,
    page,
    limit,
  });
}

export const GET = withPrivilege(PrivilegeLevel.Admin, listMeetingsHandler);
