import type { PrismaClient } from "@prisma/client";

import prisma from "~/lib/prisma";

type MeetingRecordClient = Pick<PrismaClient, "meetingRecord">;

/** Whether a MeetingRecord with this id exists (a decision may cite it). */
export async function meetingRecordExists(
  id: string,
  client: MeetingRecordClient = prisma,
): Promise<boolean> {
  const record = await client.meetingRecord.findUnique({
    where: { id },
    select: { id: true },
  });
  return record !== null;
}
