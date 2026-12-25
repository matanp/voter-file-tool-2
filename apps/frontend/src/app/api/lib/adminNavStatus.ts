/**
 * What the Admin nav and Admin home show about the state of the system: open
 * items per review queue and when each kind of data was last loaded. Callers
 * must have checked actual Admin privilege first.
 */

import { AuditAction, JobStatus, ReportType } from "@prisma/client";
import prisma from "~/lib/prisma";
import { findActiveTerm } from "~/app/api/lib/committeeValidation";
import { countReviewQueues } from "~/app/api/lib/reviewQueueCounts";
import type { AdminNavStatus } from "~/config/adminNav";

async function loadCounts(): Promise<AdminNavStatus["counts"]> {
  const term = await findActiveTerm();
  return term ? countReviewQueues(term.id) : {};
}

function lastAuditTime(action: AuditAction): Promise<Date | undefined> {
  return prisma.auditLog
    .findFirst({
      where: { action },
      orderBy: { timestamp: "desc" },
      select: { timestamp: true },
    })
    .then((row) => row?.timestamp);
}

async function loadLastImported(): Promise<AdminNavStatus["lastImported"]> {
  const [voterImport, ltedCrosswalk, weightedTable] = await Promise.all([
    // Deleting an import from the reports list doesn't undo it, so `deleted` rows count.
    prisma.report.findFirst({
      where: {
        ReportType: ReportType.VoterImport,
        status: JobStatus.COMPLETED,
        completedAt: { not: null },
      },
      orderBy: { completedAt: "desc" },
      select: { completedAt: true },
    }),
    lastAuditTime(AuditAction.CROSSWALK_IMPORTED),
    lastAuditTime(AuditAction.WEIGHTED_TABLE_IMPORTED),
  ]);
  return {
    voterImport: voterImport?.completedAt?.toISOString(),
    ltedCrosswalk: ltedCrosswalk?.toISOString(),
    weightedTable: weightedTable?.toISOString(),
  };
}

export async function loadAdminNavStatus(): Promise<AdminNavStatus> {
  const [counts, lastImported] = await Promise.all([
    loadCounts(),
    loadLastImported(),
  ]);
  return { counts, lastImported };
}
