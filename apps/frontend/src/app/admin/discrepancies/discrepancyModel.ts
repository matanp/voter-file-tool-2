import type { CommitteeList, VoterRecord } from "@prisma/client";

import type { DiscrepanciesAndCommittee } from "~/app/api/lib/utils";

/** What `/api/committee/fetchLoaded` returns. */
export type LoadedDiscrepancies = {
  recordsWithDiscrepancies: VoterRecord[];
  discrepanciesMap: [VRCNUM: string, DiscrepanciesAndCommittee][];
};

export type DiscrepancyDecision = "accepted" | "rejected";
/** Decisions made in this visit, by VRCNUM. Decided rows stay listed so they can be undone. */
export type DiscrepancyDecisions = Readonly<
  Record<string, DiscrepancyDecision>
>;

/** One ED's committee and the voters whose uploaded details disagree with the voter file. */
export type EdDiscrepancies = {
  committee: CommitteeList;
  records: VoterRecord[];
};

/** An uploaded row whose Voter ID isn't in the voter file, so it can't be accepted. */
export type UnmatchedRow = {
  VRCNUM: string;
  committee: CommitteeList;
  /** The row as uploaded. */
  fullRow: Record<string, string>;
};

/**
 * Splits the discrepancies into EDs (sorted by town, LD, ED) and rows with no voter
 * record. Every discrepancy lands in exactly one of the two.
 */
export function groupDiscrepancies(data: LoadedDiscrepancies): {
  eds: EdDiscrepancies[];
  unmatched: UnmatchedRow[];
} {
  const recordById = new Map(
    data.recordsWithDiscrepancies.map((record) => [record.VRCNUM, record]),
  );
  const edById = new Map<number, EdDiscrepancies>();
  const unmatched: UnmatchedRow[] = [];

  for (const [VRCNUM, { committee, discrepancies }] of data.discrepanciesMap) {
    const record = recordById.get(VRCNUM);
    if (!record) {
      const fullRow = discrepancies.VRCNUM?.fullRow ?? {};
      unmatched.push({ VRCNUM, committee, fullRow });
      continue;
    }
    const ed = edById.get(committee.id);
    if (ed) ed.records.push(record);
    else edById.set(committee.id, { committee, records: [record] });
  }

  const byCommittee = (
    a: { committee: CommitteeList },
    b: { committee: CommitteeList },
  ) =>
    a.committee.cityTown.localeCompare(b.committee.cityTown) ||
    a.committee.legDistrict - b.committee.legDistrict ||
    a.committee.electionDistrict - b.committee.electionDistrict;

  return {
    eds: [...edById.values()].sort(byCommittee),
    unmatched: unmatched.sort(byCommittee),
  };
}

/** Sorted towns that have anything to review. */
export function discrepancyTowns(
  rows: ReadonlyArray<{ committee: CommitteeList }>,
): string[] {
  return [...new Set(rows.map((row) => row.committee.cityTown))].sort((a, b) =>
    a.localeCompare(b),
  );
}

export function countUndecided(
  records: readonly VoterRecord[],
  decisions: DiscrepancyDecisions,
): number {
  return records.filter((record) => !decisions[record.VRCNUM]).length;
}

const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  "res address1": "Address",
  "res city": "City",
  "res state": "State",
  "res zip": "Zip Code",
  VRCNUM: "Voter ID",
  committeeAssignmentConflict: "In more than one committee",
  alreadyActiveInAnotherCommittee: "Active in another committee",
  // Keys that older uploads stored.
  Add1: "Address",
  City: "City",
  Zip: "Zip Code",
  firstname: "First Name",
  lastname: "Last Name",
};

/** A label for a stored discrepancy key; an unknown key shows as it is. */
export function discrepancyFieldLabel(key: string): string {
  return FIELD_LABELS[key] ?? key;
}
