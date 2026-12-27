import { NextResponse, type NextRequest } from "next/server";
import prisma from "~/lib/prisma";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { PrivilegeLevel } from "@prisma/client";
import type { Session } from "next-auth";
import { logAuditEvent } from "~/lib/auditLog";
import { calendarDateToDb } from "@voter-file-tool/shared-validators";
import {
  electionDateInputSchema,
  utcDayRange,
} from "~/lib/electionConfigParsing";
import { toElectionDay } from "~/lib/electionDateUtils";
import {
  HttpError,
  prismaErrorCode,
  readJson,
} from "~/app/api/lib/routeErrors";

const DUPLICATE_DATE_MESSAGE = "Election date already exists";

/** Fetch and return all electionDate records ordered by date for the admin API. */
async function getElectionDatesHandler(_req: NextRequest, _session: Session) {
  const dates = await prisma.electionDate.findMany({
    orderBy: { date: "asc" },
  });
  return NextResponse.json(dates.map(toElectionDay));
}

const createDateSchema = z.object({ date: electionDateInputSchema });

async function postElectionDateHandler(
  req: NextRequest,
  session: PrivilegedSession,
) {
  const { date } = await readJson(req, createDateSchema);
  const electionDate = calendarDateToDb(date);

  // Match by UTC day, never by exact instant: a stray non-midnight row would be missed
  // by an equality check, pass the `@unique` index (it is a different instant), and
  // land as a silent duplicate — two Nov 3 entries in the dropdown.
  const existingDate = await prisma.electionDate.findFirst({
    where: { date: utcDayRange(electionDate) },
  });
  if (existingDate) {
    throw new HttpError(409, DUPLICATE_DATE_MESSAGE);
  }

  // A concurrent add can still win the race to the unique index.
  const newDate = await prisma.electionDate
    .create({ data: { date: electionDate } })
    .catch((error: unknown) => {
      if (prismaErrorCode(error) === "P2002") {
        throw new HttpError(409, DUPLICATE_DATE_MESSAGE);
      }
      throw error;
    });

  // Fail-open, matching the bulk route: election-config edits are reference/config
  // telemetry, not membership state, so a failed audit write must not fail the add.
  await logAuditEvent(prisma, {
    actor: { userId: session.user.id, userRole: session.user.privilegeLevel },
    action: "ELECTION_DATE_CREATED",
    entity: { type: "ElectionDate", id: String(newDate.id) },
    before: null,
    after: { id: newDate.id, date },
  });

  revalidatePath("/petitions");

  return NextResponse.json(toElectionDay(newDate), { status: 201 });
}

export const GET = withPrivilege(PrivilegeLevel.Admin, getElectionDatesHandler);
export const POST = withPrivilege(
  PrivilegeLevel.Admin,
  postElectionDateHandler,
);
