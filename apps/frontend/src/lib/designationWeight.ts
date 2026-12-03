/**
 * SRS 2.7 — Designation-weight calculation engine.
 *
 * Determines how much weight a committee contributes based on
 * petitioned seats and current occupancy.
 */

import type { Prisma } from "@prisma/client";
import {
  computeDesignationWeight,
  type DesignationWeightResult,
  type SeatContribution,
} from "@voter-file-tool/shared-prisma";

// Re-exported for existing consumers; the rule itself lives in shared-prisma.
export type { SeatContribution, DesignationWeightResult };

type ComputationSeatInput = {
  seatNumber: number;
  isPetitioned: boolean;
  weight: Prisma.Decimal | number | string | null;
};

type ComputationMembershipInput = {
  seatNumber: number | null;
  membershipType: string | null;
  voterRecordId: string;
};

type ComputeDesignationWeightInput = {
  committeeListId: number;
  termId: string;
  seats: ComputationSeatInput[];
  activeMemberships: ComputationMembershipInput[];
  seatOccupants?: Map<number, ComputationMembershipInput>;
};

/**
 * Adapter around the shared `computeDesignationWeight` engine, preserving the
 * frontend's `{ committeeListId, termId, seats, activeMemberships }` call shape.
 * All number conversion happens at the response boundary (return object).
 */
export function computeDesignationWeightFromData(
  input: ComputeDesignationWeightInput,
): DesignationWeightResult {
  const { committeeListId, termId, seats, activeMemberships, seatOccupants } =
    input;

  return computeDesignationWeight({
    seats,
    memberships: activeMemberships,
    context: { committeeListId, termId },
    seatOccupants,
  });
}
