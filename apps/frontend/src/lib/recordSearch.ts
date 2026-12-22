/**
 * Record search response extras (POST /api/fetchFilteredData).
 *
 * `activeCommittee` is the committee a voter is an ACTIVE member of in the
 * active term (ticket 08). The server adds it only when the request sets
 * `includeCommittee` (record search does; other callers of the route don't)
 * and the caller's real role may see that committee's roster: Admin and
 * Developer for any committee, a Leader for committees in their assignments.
 * Otherwise the key is absent, never null, so a ReadAccess response carries
 * no membership data at all.
 *
 * `homeCommittee` is the committee for the ED the voter lives in, whether or not
 * they serve on one, under the same rules. It can differ from `activeCommittee`.
 * `openSeats` is how many more members it can take.
 *
 * `pendingCommittees` are the ones the voter has a pending submission for, oldest
 * first, under the same rules; absent when there are none. One outside a Leader's
 * assignments is left out, like a membership there.
 *
 * Plain types: the client does not parse the response (see the note on
 * `RecordSearchResult`).
 */
import type { VoterRecord } from "@prisma/client";
import {
  committeeLabelParts,
  type CommitteeRef,
} from "~/lib/committees/committeeRef";

export type RecordSearchCommittee = CommitteeRef;
export type RecordSearchHomeCommittee = CommitteeRef & { openSeats: number };

/** What the server adds to a search result; each may be absent. */
export type RecordSearchCommittees = {
  activeCommittee?: RecordSearchCommittee;
  pendingCommittees?: RecordSearchCommittee[];
  homeCommittee?: RecordSearchHomeCommittee;
};

/**
 * A record search row as the record search page holds it. The response is
 * not parsed, so the date fields arrive as strings despite the `VoterRecord`
 * type (`convertPrismaVoterRecordToAPI`); that predates ticket 08.
 */
export type RecordSearchResult = VoterRecord & RecordSearchCommittees;

/**
 * The results after `voterId` was submitted for, or seated on, their ED's
 * committee, so the page needn't search again. A new member takes a seat from
 * everyone else who lives there too.
 */
export function withVoterPlaced(
  records: RecordSearchResult[],
  voterId: string,
  outcome: "submitted" | "seated",
): RecordSearchResult[] {
  const voter = records.find((r) => r.VRCNUM === voterId);
  const home = voter?.homeCommittee;
  if (!home) return records;
  const { openSeats: _openSeats, ...committee } = home;
  const isHome = (c: RecordSearchCommittee) =>
    c.committeeListId === home.committeeListId;
  // Results read since the voter was seated already count their seat.
  if (
    outcome === "seated" &&
    voter.activeCommittee &&
    isHome(voter.activeCommittee)
  ) {
    return records;
  }

  return records.map((record) => {
    const placed = record.VRCNUM === voterId;
    if (outcome === "submitted") {
      if (!placed || record.pendingCommittees?.some(isHome)) return record;
      return {
        ...record,
        pendingCommittees: [...(record.pendingCommittees ?? []), committee],
      };
    }
    if (!record.homeCommittee || !isHome(record.homeCommittee)) return record;
    return {
      ...record,
      homeCommittee: {
        ...record.homeCommittee,
        openSeats: Math.max(0, record.homeCommittee.openSeats - 1),
      },
      ...(placed
        ? {
            activeCommittee: committee,
            pendingCommittees: record.pendingCommittees?.filter(
              (c) => !isHome(c),
            ),
          }
        : {}),
    };
  });
}

/**
 * The badge read aloud: "Committee member: GREECE, Legislative District 1,
 * Election District 5" (no LD part when the visual label drops it).
 */
export function recordSearchCommitteeSpokenLabel(
  committee: RecordSearchCommittee,
): string {
  return `Committee member: ${committeeLabelParts(committee, { spelledOut: true }).join(", ")}`;
}
