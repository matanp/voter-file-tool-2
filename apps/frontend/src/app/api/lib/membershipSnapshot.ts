/**
 * A CommitteeMembership row's state as JSON, for an audit row's before and after values. It holds
 * every column a petition result can change, so reopening the result can put them back.
 */
import { type CommitteeMembership, Prisma } from "@prisma/client";

const DATE_FIELDS = [
  "submittedAt",
  "confirmedAt",
  "activatedAt",
  "resignedAt",
  "removedAt",
  "rejectedAt",
  "resignationDateReceived",
  "exitReportedAt",
  "petitionPrimaryDate",
] as const satisfies readonly (keyof CommitteeMembership)[];

const PLAIN_FIELDS = [
  "status",
  "membershipType",
  "seatNumber",
  "rejectionNote",
  "submittedById",
  "submissionMetadata",
  "meetingRecordId",
  "resignationMethod",
  "removalReason",
  "removalNotes",
  "exitReportedById",
  "exitReportedKind",
  "resignationLetterKey",
  "resignationLetterContentType",
  "resignationLetterFileName",
  "replacementMembershipId",
  "petitionVoteCount",
  "petitionSeatNumber",
] as const satisfies readonly (keyof CommitteeMembership)[];

type SnapshotField = (typeof DATE_FIELDS)[number] | (typeof PLAIN_FIELDS)[number];
/** Fails to compile when the row gains a column that is in neither list. */
type Unlisted = Exclude<
  keyof CommitteeMembership,
  SnapshotField | "id" | "voterRecordId" | "committeeListId" | "termId"
>;
const _everyColumnListed: Unlisted extends never ? true : Unlisted = true;
void _everyColumnListed;

export type MembershipSnapshot = Record<SnapshotField, Prisma.JsonValue>;

export function membershipSnapshot(row: CommitteeMembership): MembershipSnapshot {
  const out: Partial<MembershipSnapshot> = {};
  for (const field of DATE_FIELDS) {
    out[field] = row[field]?.toISOString() ?? null;
  }
  for (const field of PLAIN_FIELDS) out[field] = row[field] ?? null;
  return out as MembershipSnapshot;
}

/** Null when the audit value is not a full snapshot (rows written before snapshots existed). */
export function parseMembershipSnapshot(
  value: Prisma.JsonValue | null,
): MembershipSnapshot | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return [...DATE_FIELDS, ...PLAIN_FIELDS].every((field) => field in value)
    ? (value as MembershipSnapshot)
    : null;
}

/** The columns that differ between two snapshots. JSON key order doesn't count. */
export function changedSnapshotFields(
  a: MembershipSnapshot,
  b: MembershipSnapshot,
): SnapshotField[] {
  return [...DATE_FIELDS, ...PLAIN_FIELDS].filter(
    (field) => canonical(a[field]) !== canonical(b[field]),
  );
}

function canonical(value: Prisma.JsonValue): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([x], [y]) => (x < y ? -1 : 1)),
        )
      : inner,
  );
}

/** The snapshot as an update that puts every one of its columns back. */
export function snapshotToUpdate(
  snapshot: MembershipSnapshot,
): Prisma.CommitteeMembershipUncheckedUpdateInput {
  const out: Record<string, unknown> = { ...snapshot };
  for (const field of DATE_FIELDS) {
    const value = snapshot[field];
    out[field] = typeof value === "string" ? new Date(value) : null;
  }
  out.submissionMetadata = snapshot.submissionMetadata ?? Prisma.DbNull;
  return out;
}
