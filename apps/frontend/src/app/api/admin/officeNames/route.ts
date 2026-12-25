import { NextResponse, type NextRequest } from "next/server";
import type { Session } from "next-auth";
import prisma from "~/lib/prisma";
import { z } from "zod";
import { PrivilegeLevel } from "@prisma/client";
import { revalidatePath } from "next/cache";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { logAuditEvent } from "~/lib/auditLog";
import {
  HttpError,
  prismaErrorCode,
  readJson,
} from "~/app/api/lib/routeErrors";

const DUPLICATE_OFFICE_MESSAGE = "Office name already exists";

async function getOfficeNamesHandler(_req: NextRequest, _session: Session) {
  const officeNames = await prisma.officeName.findMany({
    orderBy: { officeName: "asc" },
  });

  return NextResponse.json(officeNames);
}

export const GET = withPrivilege(PrivilegeLevel.Admin, getOfficeNamesHandler);

const createOfficeSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name is required")
    .max(120, "Office names can be at most 120 characters"),
});

async function createOfficeHandler(
  request: NextRequest,
  session: PrivilegedSession,
) {
  const parsed = await readJson(request, createOfficeSchema);

  const existingOffice = await prisma.officeName.findFirst({
    where: { officeName: { equals: parsed.name, mode: "insensitive" } },
  });

  if (existingOffice) {
    throw new HttpError(409, DUPLICATE_OFFICE_MESSAGE);
  }

  // A concurrent add can still win the race to the unique index.
  const newOffice = await prisma.officeName
    .create({ data: { officeName: parsed.name } })
    .catch((error: unknown) => {
      if (prismaErrorCode(error) === "P2002") {
        throw new HttpError(409, DUPLICATE_OFFICE_MESSAGE);
      }
      throw error;
    });

  // Fail-open, matching the bulk route: election-config edits are reference/config
  // telemetry, not membership state, so a failed audit write must not fail the add.
  await logAuditEvent(prisma, {
    actor: { userId: session.user.id, userRole: session.user.privilegeLevel },
    action: "OFFICE_NAME_CREATED",
    entity: { type: "OfficeName", id: String(newOffice.id) },
    before: null,
    after: { id: newOffice.id, officeName: newOffice.officeName },
  });

  revalidatePath("/petitions");
  return NextResponse.json(newOffice, { status: 201 });
}

export const POST = withPrivilege(PrivilegeLevel.Admin, createOfficeHandler);
