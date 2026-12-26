import { NextResponse, type NextRequest } from "next/server";
import prisma from "~/lib/prisma";
import {
  AuditAction,
  PrivilegeLevel,
  type CommitteeTerm,
} from "@prisma/client";
import {
  calendarDateFromDb,
  updateTermSchema,
} from "@voter-file-tool/shared-validators";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import {
  HttpError,
  prismaErrorCode,
  readJson,
} from "~/app/api/lib/routeErrors";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import { toCommitteeTermResponse } from "~/lib/committeeTerm";
import { parseTermDateRange } from "~/lib/dateUtils";

type RouteContext = { params?: Promise<{ id: string }> };

const DUPLICATE_LABEL_MESSAGE = "Term with this label already exists";

/** Reads the `[id]` route param, or returns a 404 response. */
async function readTermId(
  contextArgs: unknown[],
): Promise<{ id: string } | { response: NextResponse }> {
  const context = contextArgs[0] as RouteContext | undefined;
  const params = context?.params;
  if (!params) {
    return {
      response: NextResponse.json({ error: "Not found" }, { status: 404 }),
    };
  }
  const { id } = await params;
  return { id };
}

/** Set a term as the active term. Deactivates all others. */
async function setActiveHandler(
  _req: NextRequest,
  session: PrivilegedSession,
  ...contextArgs: unknown[]
) {
  const route = await readTermId(contextArgs);
  if ("response" in route) {
    return route.response;
  }
  const { id } = route;

  const userRole = session.user.privilegeLevel;

  const activated = await prisma.$transaction(async (tx) => {
    const term = await tx.committeeTerm.findUnique({
      where: { id },
    });

    if (!term) {
      return false;
    }

    const previousActive = await tx.committeeTerm.findFirst({
      where: { isActive: true },
    });

    await tx.committeeTerm.updateMany({
      where: { isActive: true },
      data: { isActive: false },
    });
    await tx.committeeTerm.update({
      where: { id },
      data: { isActive: true },
    });

    // Fail closed: the active term drives every committee read, so roll the
    // activation back if the audit row cannot be written.
    await logAuditEventOrThrow(tx, {
      actor: { userId: session.user.id, userRole },
      action: AuditAction.TERM_UPDATED,
      entity: { type: "CommitteeTerm", id },
      before: { isActive: term.isActive, label: term.label },
      after: { isActive: true, label: term.label },
      metadata: { previousActiveTermId: previousActive?.id ?? null },
    });

    return true;
  });

  if (!activated) {
    return NextResponse.json({ error: "Term not found" }, { status: 404 });
  }

  return NextResponse.json({ success: true, activeTermId: id });
}

/** Updates a term's label and calendar dates. Does not change isActive. */
async function updateTermHandler(
  req: NextRequest,
  session: PrivilegedSession,
  ...contextArgs: unknown[]
) {
  const route = await readTermId(contextArgs);
  if ("response" in route) {
    return route.response;
  }
  const { id } = route;

  const { label, startDate, endDate } = await readJson(req, updateTermSchema);
  const dates = parseTermDateRange(startDate, endDate);
  if (!dates.ok) {
    return NextResponse.json({ error: dates.error }, { status: 400 });
  }

  const userRole = session.user.privilegeLevel;

  type UpdateOutcome =
    | { status: "not_found" }
    | { status: "duplicate" }
    | { status: "updated"; term: CommitteeTerm };

  const outcome = await prisma
    .$transaction<UpdateOutcome>(async (tx) => {
      const term = await tx.committeeTerm.findUnique({
        where: { id },
      });

      if (!term) {
        return { status: "not_found" };
      }

      const duplicate = await tx.committeeTerm.findUnique({
        where: { label },
      });
      if (duplicate && duplicate.id !== id) {
        return { status: "duplicate" };
      }

      const updated = await tx.committeeTerm.update({
        where: { id },
        data: {
          label,
          startDate: dates.start,
          endDate: dates.end,
        },
      });

      // Fail closed: roll the edit back if the audit row cannot be written.
      await logAuditEventOrThrow(tx, {
        actor: { userId: session.user.id, userRole },
        action: AuditAction.TERM_UPDATED,
        entity: { type: "CommitteeTerm", id },
        before: {
          label: term.label,
          startDate: calendarDateFromDb(term.startDate),
          endDate: calendarDateFromDb(term.endDate),
        },
        after: {
          label: updated.label,
          startDate: calendarDateFromDb(updated.startDate),
          endDate: calendarDateFromDb(updated.endDate),
        },
      });

      return { status: "updated", term: updated };
    })
    .catch((error: unknown) => {
      if (prismaErrorCode(error) === "P2002") {
        throw new HttpError(409, DUPLICATE_LABEL_MESSAGE);
      }
      throw error;
    });

  if (outcome.status === "not_found") {
    return NextResponse.json({ error: "Term not found" }, { status: 404 });
  }
  if (outcome.status === "duplicate") {
    throw new HttpError(409, DUPLICATE_LABEL_MESSAGE);
  }

  return NextResponse.json(toCommitteeTermResponse(outcome.term));
}

export const PATCH = withPrivilege(PrivilegeLevel.Admin, setActiveHandler);
export const PUT = withPrivilege(PrivilegeLevel.Admin, updateTermHandler);
