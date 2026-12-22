import { NextResponse, type NextRequest } from "next/server";
import prisma from "~/lib/prisma";
import { AuditAction, PrivilegeLevel } from "@prisma/client";
import { createTermSchema } from "@voter-file-tool/shared-validators";
import {
  withPrivilege,
  type SessionWithUser,
} from "~/app/api/lib/withPrivilege";
import {
  HttpError,
  prismaErrorCode,
  readJson,
} from "~/app/api/lib/routeErrors";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import { parseTermDateRange } from "~/lib/dateUtils";

const DUPLICATE_LABEL_MESSAGE = "Term with this label already exists";

/** List all committee terms ordered by start date descending. */
async function getTermsHandler(_req: NextRequest, _session: SessionWithUser) {
  const terms = await prisma.committeeTerm.findMany({
    orderBy: { startDate: "desc" },
  });
  return NextResponse.json(terms);
}

/** Handles POST /terms: validates body and creates a new CommitteeTerm. */
async function postTermHandler(req: NextRequest, session: SessionWithUser) {
  const { label, startDate, endDate } = await readJson(req, createTermSchema);
  const dates = parseTermDateRange(startDate, endDate);
  if (!dates.ok) {
    return NextResponse.json({ error: dates.error }, { status: 400 });
  }

  const userRole = session.user.privilegeLevel ?? PrivilegeLevel.Admin;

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
      await logAuditEventOrThrow(
        session.user.id,
        userRole,
        AuditAction.TERM_CREATED,
        "CommitteeTerm",
        created.id,
        null,
        {
          label: created.label,
          startDate: created.startDate.toISOString(),
          endDate: created.endDate.toISOString(),
          isActive: created.isActive,
        },
        undefined,
        tx,
      );

      return created;
    })
    .catch((error: unknown) => {
      if (prismaErrorCode(error) === "P2002") {
        throw new HttpError(409, DUPLICATE_LABEL_MESSAGE);
      }
      throw error;
    });

  return NextResponse.json(term, { status: 201 });
}

export const GET = withPrivilege(PrivilegeLevel.Admin, getTermsHandler);
export const POST = withPrivilege(PrivilegeLevel.Admin, postTermHandler);
