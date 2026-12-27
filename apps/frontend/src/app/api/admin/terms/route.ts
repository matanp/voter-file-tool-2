import { NextResponse, type NextRequest } from "next/server";
import prisma from "~/lib/prisma";
import { AuditAction, PrivilegeLevel } from "@prisma/client";
import {
  calendarDateFromDb,
  createTermSchema,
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

const DUPLICATE_LABEL_MESSAGE = "Term with this label already exists";

/** List all committee terms ordered by start date descending. */
async function getTermsHandler(_req: NextRequest, _session: PrivilegedSession) {
  const terms = await prisma.committeeTerm.findMany({
    orderBy: { startDate: "desc" },
  });
  return NextResponse.json(terms.map(toCommitteeTermResponse));
}

/** Handles POST /terms: validates body and creates a new CommitteeTerm. */
async function postTermHandler(req: NextRequest, session: PrivilegedSession) {
  const { label, startDate, endDate } = await readJson(req, createTermSchema);
  const dates = parseTermDateRange(startDate, endDate);
  if (!dates.ok) {
    return NextResponse.json({ error: dates.error }, { status: 400 });
  }

  const userRole = session.user.privilegeLevel;

  const existing = await prisma.committeeTerm.findUnique({
    where: { label },
  });

  if (existing) {
    throw new HttpError(409, DUPLICATE_LABEL_MESSAGE);
  }

  const term = await prisma
    .$transaction(async (tx) => {
      const created = await tx.committeeTerm.create({
        data: {
          label,
          startDate: dates.start,
          endDate: dates.end,
          isActive: false,
        },
      });

      // Fail closed: roll the create back if the audit row cannot be written.
      await logAuditEventOrThrow(tx, {
        actor: { userId: session.user.id, userRole },
        action: AuditAction.TERM_CREATED,
        entity: { type: "CommitteeTerm", id: created.id },
        before: null,
        after: {
          label: created.label,
          startDate: calendarDateFromDb(created.startDate),
          endDate: calendarDateFromDb(created.endDate),
          isActive: created.isActive,
        },
      });

      return created;
    })
    .catch((error: unknown) => {
      if (prismaErrorCode(error) === "P2002") {
        throw new HttpError(409, DUPLICATE_LABEL_MESSAGE);
      }
      throw error;
    });

  return NextResponse.json(toCommitteeTermResponse(term), { status: 201 });
}

export const GET = withPrivilege(PrivilegeLevel.Admin, getTermsHandler);
export const POST = withPrivilege(PrivilegeLevel.Admin, postTermHandler);
