/**
 * Every committee matching a where-clause as an `EdRollup`, with the vacancy
 * and pending math the workspace grid shows. Shared by the roster endpoint
 * (the grid) and the signed-in home page, so both count seats the same way.
 *
 * Lean: seat numbers and active-membership seat numbers only, no voter
 * records, so it costs O(committees in scope).
 */

import type { Prisma } from "@prisma/client";
import prisma from "~/lib/prisma";
import {
  ACTIVE_MEMBERSHIP_STATUS,
  getGovernanceConfig,
} from "~/app/api/lib/committeeValidation";
import { pendingItemsWhere } from "~/app/api/lib/pendingExitReports";
import {
  buildEdRollups,
  type RosterCommitteeCore,
} from "~/app/api/committee/roster/buildSeatRosterRows";
import type { EdRollup } from "~/lib/validations/committee";

/** Grid order: town, LD, ED. The triple is unique within a term. */
export const ROSTER_ORDER: Prisma.CommitteeListOrderByWithRelationInput[] = [
  { cityTown: "asc" },
  { legDistrict: "asc" },
  { electionDistrict: "asc" },
];

export type CommitteeRollups = {
  rollups: EdRollup[];
  /** The governance seat cap the rollups were priced with. */
  maxSeatsPerLted: number;
};

/**
 * Rollups for the committees `where` matches, in grid order. `where` carries
 * the caller's scope; this function never widens it.
 */
export async function loadCommitteeRollups(
  where: Prisma.CommitteeListWhereInput,
  termId: string,
): Promise<CommitteeRollups> {
  const [committees, config] = await Promise.all([
    prisma.committeeList.findMany({
      where,
      select: {
        id: true,
        cityTown: true,
        legDistrict: true,
        electionDistrict: true,
        seats: {
          select: { seatNumber: true, isPetitioned: true, weight: true },
          orderBy: { seatNumber: "asc" },
        },
        memberships: {
          where: { status: ACTIVE_MEMBERSHIP_STATUS, termId },
          select: {
            seatNumber: true,
            membershipType: true,
            voterRecordId: true,
          },
        },
        _count: {
          select: {
            memberships: { where: pendingItemsWhere(termId) },
          },
        },
      },
      orderBy: ROSTER_ORDER,
    }),
    getGovernanceConfig(),
  ]);

  const rollups = buildEdRollups(
    committees.map(
      (c): RosterCommitteeCore => ({
        ...c,
        pendingCount: c._count.memberships,
      }),
    ),
    { termId, maxSeatsPerLted: config.maxSeatsPerLted },
  );
  return { rollups, maxSeatsPerLted: config.maxSeatsPerLted };
}
