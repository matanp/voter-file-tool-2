import React from "react";
import { calendarDateFromDb } from "@voter-file-tool/shared-validators";
import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import { getActiveTermId } from "~/app/api/lib/committeeValidation";
import { getAdminPageAccess } from "~/lib/getAdminPageAccess";
import prisma from "~/lib/prisma";
import { MeetingsManagement } from "./MeetingsManagement";

export const dynamic = "force-dynamic";

export default async function MeetingsPage() {
  const access = await getAdminPageAccess();
  if (!access.ok) {
    return <AdminPageAccessDenied />;
  }

  let activeTermId: string | null = null;
  try {
    activeTermId = await getActiveTermId();
  } catch {
    // No active term
  }

  if (activeTermId == null) {
    return (
      <div className="w-full p-6">
        <h1 className="primary-header mb-6">Meetings</h1>
        <p className="text-muted-foreground">
          No active committee term is set. Configure an active term to manage meetings.
        </p>
      </div>
    );
  }

  const meetings = await prisma.meetingRecord.findMany({
    orderBy: { meetingDate: "desc" },
    take: 20,
    include: {
      _count: { select: { memberships: true } },
      createdBy: { select: { name: true, email: true } },
    },
  });

  const serializedMeetings = meetings.map((m) => ({
    id: m.id,
    meetingDate: calendarDateFromDb(m.meetingDate),
    meetingType: m.meetingType,
    notes: m.notes,
    createdBy: m.createdBy,
    createdAt: m.createdAt.toISOString(),
    membershipCount: m._count.memberships,
  }));

  return (
    <div className="w-full p-6">
      <h1 className="primary-header mb-6">Meetings</h1>
      <MeetingsManagement
        activeTermId={activeTermId}
        initialMeetings={serializedMeetings}
      />
    </div>
  );
}
