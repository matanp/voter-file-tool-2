import { NextResponse, type NextRequest } from "next/server";
import prisma from "~/lib/prisma";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { PrivilegeLevel } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { calendarDateFromDb } from "@voter-file-tool/shared-validators";
import { logAuditEvent } from "~/lib/auditLog";
import { toElectionDay } from "~/lib/electionDateUtils";
import { HttpError, readJson } from "~/app/api/lib/routeErrors";

type RouteContext = { params?: Promise<{ id: string }> };

async function deleteElectionDateHandler(
  _req: NextRequest,
  session: PrivilegedSession,
  ...contextArgs: unknown[]
) {
  const context = contextArgs[0] as RouteContext | undefined;
  const params = context?.params;
  if (!params) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const { id: idString } = await params;
  const id = parseInt(idString, 10);

  if (isNaN(id)) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const deleted = await prisma.electionDate.delete({ where: { id } });

  // Fail-open, matching the create and bulk routes: election-config edits are
  // reference/config telemetry, not membership state, so a failed audit write must
  // not turn a successful delete into a 500.
  await logAuditEvent(prisma, {
    actor: { userId: session.user.id, userRole: session.user.privilegeLevel },
    action: "ELECTION_DATE_DELETED",
    entity: { type: "ElectionDate", id: String(deleted.id) },
    before: { id: deleted.id, date: calendarDateFromDb(deleted.date) },
    after: null,
  });
  return NextResponse.json({ id, message: "Election date deleted" });
}

const updateElectionDateSchema = z.object({ isPrimary: z.boolean() });

async function patchElectionDateHandler(
  req: NextRequest,
  session: PrivilegedSession,
  ...contextArgs: unknown[]
) {
  const context = contextArgs[0] as RouteContext | undefined;
  const params = context?.params;
  if (!params) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const id = parseInt((await params).id, 10);
  if (isNaN(id)) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }
  const { isPrimary } = await readJson(req, updateElectionDateSchema);

  const before = await prisma.electionDate.findUnique({ where: { id } });
  if (!before) {
    throw new HttpError(404, "That election date no longer exists.");
  }
  const updated = await prisma.electionDate.update({
    where: { id },
    data: { isPrimary },
  });

  // Fail-open, as for the other election-config edits.
  await logAuditEvent(prisma, {
    actor: { userId: session.user.id, userRole: session.user.privilegeLevel },
    action: "ELECTION_DATE_UPDATED",
    entity: { type: "ElectionDate", id: String(id) },
    before: toElectionDay(before),
    after: toElectionDay(updated),
  });

  revalidatePath("/petitions");
  return NextResponse.json(toElectionDay(updated));
}

export const PATCH = withPrivilege(
  PrivilegeLevel.Admin,
  patchElectionDateHandler,
);

export const DELETE = withPrivilege(
  PrivilegeLevel.Admin,
  deleteElectionDateHandler,
);
