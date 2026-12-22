/**
 * /api/admin/committees/missing
 *
 * GET  — preview voter-file EDs that have no committee in the active term.
 * POST — create those committees (with empty seats) so every ED can be picked
 *        in the committee menus and filled.
 */

import { type NextRequest, NextResponse } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import prisma from "~/lib/prisma";
import { z } from "zod";
import { readJson } from "~/app/api/lib/routeErrors";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import type { PrivilegedSession } from "~/app/api/lib/withPrivilege";
import {
  getActiveTerm,
  findActiveTerm,
  getGovernanceConfig,
} from "~/app/api/lib/committeeValidation";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import {
  createCommittees,
  findMissingCommittees,
} from "~/lib/committees/missingCommittees";

export const maxDuration = 60;

// Each committee needs a row plus its seats; a full county is a few hundred rows.
const CREATE_TRANSACTION_TIMEOUT_MS = 30_000;

async function getHandler() {
  const term = await getActiveTerm();
  const { missing, unknownTownCodes } = await findMissingCommittees(term.id);
  return NextResponse.json({
    termId: term.id,
    termLabel: term.label,
    missing,
    unknownTownCodes,
  });
}

const createMissingSchema = z.object({ termId: z.string().min(1) });

async function postHandler(req: NextRequest, session: PrivilegedSession) {
  const { termId } = await readJson(req, createMissingSchema);

  const result = await prisma.$transaction(
    async (tx) => {
      const term = await findActiveTerm(tx);
      if (!term || term.id !== termId) return null;

      const { maxSeatsPerLted } = await getGovernanceConfig();
      const { missing } = await findMissingCommittees(term.id, tx);
      const committees = missing.map(
        ({ cityTown, legDistrict, electionDistrict }) => ({
          cityTown,
          legDistrict,
          electionDistrict,
        }),
      );
      const counts = await createCommittees(
        tx,
        term.id,
        committees,
        maxSeatsPerLted,
      );

      if (counts.committeesCreated > 0) {
        await logAuditEventOrThrow(tx, {
          actor: {
            userId: session.user.id,
            userRole: session.user.privilegeLevel,
          },
          action: "MISSING_COMMITTEES_CREATED",
          entity: {
            type: "CommitteeList",
            id: `missing-${term.id}-${Date.now()}`,
          },
          before: null,
          after: { ...counts, committees },
          metadata: { termId: term.id, source: "voterFile" },
        });
      }

      return { termId: term.id, ...counts };
    },
    { timeout: CREATE_TRANSACTION_TIMEOUT_MS },
  );

  if (!result) {
    return NextResponse.json(
      {
        error: "The active term changed. Refresh the preview and try again.",
      },
      { status: 409 },
    );
  }
  return NextResponse.json({ success: true, ...result });
}

export const GET = withPrivilege(PrivilegeLevel.Admin, getHandler);
export const POST = withPrivilege(PrivilegeLevel.Admin, postHandler);
