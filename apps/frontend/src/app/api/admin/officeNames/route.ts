import { NextResponse, type NextRequest } from "next/server";
import type { Session } from "next-auth";
import prisma from "~/lib/prisma";
import { z, ZodError } from "zod";
import { Prisma, PrivilegeLevel } from "@prisma/client";
import { revalidatePath } from "next/cache";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { logAuditEvent } from "~/lib/auditLog";

async function getOfficeNamesHandler(_req: NextRequest, _session: Session) {
  try {
    const officeNames = await prisma.officeName.findMany({
      orderBy: { officeName: "asc" },
    });

    return NextResponse.json(officeNames);
  } catch (error) {
    console.error("Error fetching office names:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

export const GET = withPrivilege(PrivilegeLevel.Admin, getOfficeNamesHandler);

const createOfficeSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
});

async function createOfficeHandler(
  request: NextRequest,
  session: PrivilegedSession,
) {
  try {
    const body = (await request.json()) as unknown;
    const parsed = createOfficeSchema.parse(body);

    const existingOffice = await prisma.officeName.findFirst({
      where: { officeName: { equals: parsed.name, mode: "insensitive" } },
    });

    if (existingOffice) {
      return NextResponse.json(
        { error: "Office name already exists" },
        { status: 409 },
      );
    }

    const newOffice = await prisma.officeName.create({
      data: { officeName: parsed.name },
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
  } catch (error) {
    // Handle validation/parse errors (400)
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: "Invalid input", issues: error.flatten() },
        { status: 400 },
      );
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Malformed JSON" }, { status: 400 });
    }

    // Handle Prisma unique constraint violation (409)
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "Office name already exists" },
        { status: 409 },
      );
    }

    // Handle all other unexpected server errors (500)
    console.error("Error creating office name:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

export const POST = withPrivilege(PrivilegeLevel.Admin, createOfficeHandler);
