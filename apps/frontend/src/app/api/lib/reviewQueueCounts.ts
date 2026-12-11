/**
 * Open-item counts for the Admin review queues, read countywide. Callers must
 * have checked actual Admin privilege first. Used by the signed-in home's
 * "Needs attention" list; meant for the Admin sidebar counts too (ui-makeover 15).
 */

import { EligibilityFlagStatus } from "@prisma/client";
import prisma from "~/lib/prisma";
import { countPendingItems } from "~/app/api/lib/pendingExitReports";

export type ReviewQueueCounts = {
  /** SUBMITTED memberships plus pending Exit Reports (`/committees/requests`). */
  pendingReview: number;
  /** Eligibility flags awaiting a decision in the term (`/admin/eligibility-flags`). */
  eligibilityFlags: number;
  /** Upload discrepancies not yet resolved (`/admin/discrepancies`). */
  discrepancies: number;
};

export async function countReviewQueues(
  termId: string,
): Promise<ReviewQueueCounts> {
  const [pendingReview, eligibilityFlags, discrepancies] = await Promise.all([
    countPendingItems(termId),
    prisma.eligibilityFlag.count({
      where: { termId, status: EligibilityFlagStatus.PENDING },
    }),
    prisma.committeeUploadDiscrepancy.count({ where: { resolvedAt: null } }),
  ]);
  return { pendingReview, eligibilityFlags, discrepancies };
}
