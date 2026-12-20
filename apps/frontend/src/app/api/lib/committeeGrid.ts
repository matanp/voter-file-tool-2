/**
 * The committees grid for one caller: every committee in their scope as an
 * `EdRollup`, the scope-wide summary, and the filter values available to them.
 * Carries no voter records, so no contact info.
 *
 * Shared by `GET /api/committee/roster` and the /committees page, which sends
 * the grid with the page, so both apply the same Leader scope.
 */

import type { Prisma, PrivilegeLevel } from "@prisma/client";
import prisma from "~/lib/prisma";
import {
  buildJurisdictionWhere,
  getUserJurisdictions,
} from "~/app/api/lib/committeeValidation";
import { loadCommitteeRollups } from "~/app/api/lib/committeeRollups";
import { summarizeEdRollups } from "~/lib/summarizeEdRollups";
import type {
  EdRollup,
  RosterFilters,
  RosterSummary,
} from "~/lib/validations/committee";

/** Distinct (cityTown, legDistrict) pairs → filter values, in grid order. */
function toFilters(
  pairs: Array<{ cityTown: string; legDistrict: number }>,
): RosterFilters {
  const towns: string[] = [];
  const legDistricts: RosterFilters["legDistricts"] = [];
  const seenPairs = new Set<string>();
  for (const { cityTown, legDistrict } of pairs) {
    if (!towns.includes(cityTown)) towns.push(cityTown);
    const key = `${cityTown}\u0000${String(legDistrict)}`;
    if (!seenPairs.has(key)) {
      seenPairs.add(key);
      legDistricts.push({ cityTown, legDistrict });
    }
  }
  return { towns, legDistricts };
}

export type CommitteeGrid = {
  /** The requested scope, for follow-up queries that must not widen it. */
  where: Prisma.CommitteeListWhereInput;
  /** Every committee in the requested scope, in grid order. */
  rollups: EdRollup[];
  summary: RosterSummary;
  /** Filter values in the caller's base scope, before any narrowing. */
  filters: RosterFilters;
  /** The governance seat cap the rollups were priced with. */
  maxSeatsPerLted: number;
};

/** `privilegeLevel` must be the session's actual privilege, never client state. */
export async function loadCommitteeGrid({
  userId,
  privilegeLevel,
  termId,
  cityTown,
  legDistrict,
}: {
  userId: string;
  privilegeLevel: PrivilegeLevel;
  termId: string;
  cityTown?: string;
  legDistrict?: number;
}): Promise<CommitteeGrid> {
  const jurisdictions = await getUserJurisdictions(
    userId,
    termId,
    privilegeLevel,
  );

  // Base scope = active term ∩ caller's authority (Admin: county-wide;
  // Leader: their jurisdiction OR-filter). Empty jurisdictions -> { OR: [] }
  // -> matches nothing (correct empty result). Filter values come from here.
  const baseWhere: Prisma.CommitteeListWhereInput = {
    termId,
    ...(jurisdictions !== null ? buildJurisdictionWhere(jurisdictions) : {}),
  };

  // Requested scope = base scope AND the optional cityTown / legDistrict
  // narrowing. Out-of-scope requests AND to no rows (empty roster), so no
  // 403 is needed. Rollups and the summary come from here.
  const where: Prisma.CommitteeListWhereInput = {
    ...baseWhere,
    ...(cityTown !== undefined ? { cityTown } : {}),
    ...(legDistrict !== undefined ? { legDistrict } : {}),
  };

  const [{ rollups, maxSeatsPerLted }, filterPairs] = await Promise.all([
    loadCommitteeRollups(where, termId),
    prisma.committeeList.findMany({
      where: baseWhere,
      select: { cityTown: true, legDistrict: true },
      distinct: ["cityTown", "legDistrict"],
      orderBy: [{ cityTown: "asc" }, { legDistrict: "asc" }],
    }),
  ]);

  return {
    where,
    rollups,
    summary: summarizeEdRollups(rollups),
    filters: toFilters(filterPairs),
    maxSeatsPerLted,
  };
}
