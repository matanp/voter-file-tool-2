import { ReportType } from "@prisma/client";
import { unstable_cache } from "next/cache";
import { formatInstantDateForDisplay } from "~/lib/dateUtils";
import prisma from "~/lib/prisma";
import { findMissingCommittees } from "./missingCommittees";

const DAY_SECONDS = 24 * 60 * 60;

/**
 * The arguments after `termId` only vary the cache key. `_day` covers voter
 * changes that no import report records, such as a direct database load: an entry
 * that only expires is still served once, however old, while a new one loads.
 */
const cachedCount = unstable_cache(
  async (
    termId: string,
    _committeeCount: number,
    _newestCommitteeId: number | null,
    _lastImport: string | null,
    _day: string,
  ) => (await findMissingCommittees(termId)).missing.length,
  ["missing-committees-count"],
  { revalidate: DAY_SECONDS },
);

/**
 * How many voter-file EDs have no committee in the term. Finding them groups the
 * whole voter table (seconds in production), so the count is cached until a
 * committee is added or removed, a voter import ends or the day changes.
 */
export async function countMissingCommittees(termId: string): Promise<number> {
  const [committees, lastImport] = await Promise.all([
    prisma.committeeList.aggregate({
      where: { termId },
      _count: true,
      _max: { id: true },
    }),
    // Failed imports count too: they can have written some of their rows.
    prisma.report.findFirst({
      where: { ReportType: ReportType.VoterImport, completedAt: { not: null } },
      orderBy: { completedAt: "desc" },
      select: { completedAt: true },
    }),
  ]);
  return cachedCount(
    termId,
    committees._count,
    committees._max.id,
    lastImport?.completedAt?.toISOString() ?? null,
    formatInstantDateForDisplay(new Date()),
  );
}
