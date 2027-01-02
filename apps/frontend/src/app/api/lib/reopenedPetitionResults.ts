/**
 * Petition results that were reopened. Their wins stay in the audit log, which is append-only, but
 * never took effect, so readers of MEMBER_ACTIVATED rows leave them out.
 */
import type { Prisma } from "@prisma/client";
import { z } from "zod";

const resultSchema = z.object({ recordedAt: z.string() });
const recordedAtOf = (metadata: Prisma.JsonValue): string | undefined =>
  resultSchema.safeParse(metadata).data?.recordedAt;

/** The `recordedAt` of each reopened result of a committee. */
export async function findReopenedResults(
  db: Pick<Prisma.TransactionClient, "auditLog">,
  committeeListId: number,
): Promise<ReadonlySet<string>> {
  const rows = await db.auditLog.findMany({
    where: {
      entityType: "CommitteeList",
      entityId: String(committeeListId),
      action: "PETITION_REOPENED",
    },
    select: { metadata: true },
  });
  return new Set(rows.flatMap((row) => recordedAtOf(row.metadata) ?? []));
}

export function isWinOfReopenedResult(
  activationMetadata: Prisma.JsonValue,
  reopened: ReadonlySet<string>,
): boolean {
  const recordedAt = recordedAtOf(activationMetadata);
  return recordedAt !== undefined && reopened.has(recordedAt);
}
