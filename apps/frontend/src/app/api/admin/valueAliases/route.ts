import { NextResponse, type NextRequest } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import { z } from "zod";
import { VALUE_ALIAS_FIELDS } from "@voter-file-tool/shared-validators";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { HttpError, readJson } from "~/app/api/lib/routeErrors";
import { logAuditEvent } from "~/lib/auditLog";
import prisma from "~/lib/prisma";

const createAliasSchema = z.object({
  field: z.enum(VALUE_ALIAS_FIELDS),
  variant: z.string().min(1),
  preferred: z.string().min(1),
});

async function createValueAliasHandler(
  req: NextRequest,
  session: PrivilegedSession,
) {
  const { field, variant, preferred } = await readJson(req, createAliasSchema);

  if (variant === preferred) {
    throw new HttpError(400, "Pick two different spellings.");
  }

  const alias = await prisma.$transaction(async (tx) => {
    // Two adds at once (A means B, B means C) could each pass the checks below
    // and together form a chain, which search doesn't follow.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('VoterValueAlias'))`;

    const lists = await tx.dropdownLists.findFirst({
      select: { [field]: true },
    });
    const known = lists?.[field] ?? [];
    for (const value of [variant, preferred]) {
      if (!known.includes(value)) {
        throw new HttpError(400, `"${value}" isn't in the voter file.`);
      }
    }

    const related = await tx.voterValueAlias.findMany({
      where: {
        field,
        OR: [{ variant: { in: [variant, preferred] } }, { preferred: variant }],
      },
    });
    for (const other of related) {
      if (other.variant === variant) {
        throw new HttpError(
          409,
          `"${variant}" is already grouped under "${other.preferred}".`,
        );
      }
      if (other.variant === preferred) {
        throw new HttpError(
          409,
          `"${preferred}" is itself grouped under "${other.preferred}". Use that spelling instead.`,
        );
      }
      throw new HttpError(
        409,
        `Other spellings are grouped under "${variant}". Remove them first.`,
      );
    }

    return tx.voterValueAlias.create({ data: { field, variant, preferred } });
  });

  await logAuditEvent(prisma, {
    actor: { userId: session.user.id, userRole: session.user.privilegeLevel },
    action: "VALUE_ALIAS_CREATED",
    entity: { type: "VoterValueAlias", id: String(alias.id) },
    before: null,
    after: { field, variant, preferred },
  });

  return NextResponse.json(alias, { status: 201 });
}

export const POST = withPrivilege(
  PrivilegeLevel.Admin,
  createValueAliasHandler,
);
