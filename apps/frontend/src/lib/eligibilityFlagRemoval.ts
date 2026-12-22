import type { EligibilityFlagReason, RemovalReason } from "@prisma/client";

/**
 * The removal reason recorded when an Admin confirms a flag. The review route
 * writes it and the review pane tells the Admin about it beforehand.
 */
export const FLAG_REMOVAL_REASONS: Record<
  EligibilityFlagReason,
  RemovalReason
> = {
  PARTY_MISMATCH: "PARTY_CHANGE",
  ASSEMBLY_DISTRICT_MISMATCH: "MOVED_OUT_OF_DISTRICT",
  POSSIBLY_INACTIVE: "INACTIVE_REGISTRATION",
  VOTER_NOT_FOUND: "OTHER",
};
