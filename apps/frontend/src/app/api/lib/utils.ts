import type {
  CommitteeList,
  MembershipType,
  VoterRecord,
} from "@prisma/client";
import {
  formatVoterName,
  formatVoterStreetAddress,
  searchQueryFieldSchema,
} from "@voter-file-tool/shared-validators";
import type { RosterClaimedVoter } from "~/app/api/admin/bulkLoadCommittees/rosterFormats/types";
import { z } from "zod";
import {
  dropdownItems,
  type DropdownItem,
  isDropdownItem,
} from "~/lib/dropdownItems";

export { dropdownItems, type DropdownItem, isDropdownItem };

/** Upper-cases, collapses whitespace and drops a trailing period ("JR."). */
function normalizeName(name: string): string {
  return name.trim().split(/\s+/).join(" ").toUpperCase().replace(/\.$/, "");
}

/**
 * A source-file name column includes the suffix ("JOHN Q DOE JR"), which the voter file keeps
 * in its own column. The claimed name matches with the suffix, or without it, since some
 * rosters leave it off.
 */
function nameMatches(claimed: string, record: VoterRecord): boolean {
  const normalizedClaim = normalizeName(claimed);
  return (
    normalizedClaim === normalizeName(formatVoterName(record)) ||
    normalizedClaim === normalizeName(formatVoterName({ ...record, suffixName: null }))
  );
}

/**
 * County exports put "APT" in front of the stored apartment even when it names its own unit
 * ("APT LOT 5"), where `formatVoterStreetAddress` prints "LOT 5". Either form matches.
 */
function addressMatches(claimed: string, record: VoterRecord): boolean {
  if (claimed === formatVoterStreetAddress(record)) return true;
  const apartment = record.apartment?.trim().replace(/\s+/g, " ");
  if (!apartment) return false;
  const withoutApartment = formatVoterStreetAddress({ ...record, apartment: null });
  return claimed === `${withoutApartment} APT ${apartment}`;
}

/**
 * The voter attributes an import compares against the voter file. `claimedField` names the
 * canonical roster entry's field; `discrepancyKey` is the key stored on the discrepancy
 * record, kept as it is so discrepancy resolution and its audit metadata are unaffected.
 * `matches`, where given, replaces the default exact comparison.
 *
 * Source-file column names do not appear here: a parser has already mapped them.
 */
const DISCREPENCY_FIELDS = [
  {
    claimedField: "name",
    discrepancyKey: "name",
    existingField: formatVoterName,
    matches: nameMatches,
  },
  {
    claimedField: "address1",
    discrepancyKey: "res address1",
    existingField: formatVoterStreetAddress,
    matches: addressMatches,
  },
  { claimedField: "city", discrepancyKey: "res city", existingField: "city" },
  { claimedField: "state", discrepancyKey: "res state", existingField: "state" },
  { claimedField: "zip", discrepancyKey: "res zip", existingField: "zipCode" },
] as const;

export type Discrepancy = Record<
  string,
  { incoming: string; existing: string; fullRow?: Record<string, string> }
>;

export type DiscrepanciesAndCommittee = {
  discrepancies: Discrepancy;
  committee: CommitteeList;
  /**
   * How the source roster says this person won the seat, carried alongside the
   * disagreement so that resolving it can record the way the seat was actually won.
   * Null only where no roster entry stands behind the row.
   */
  incomingMembershipType: MembershipType | null;
};

/**
 * Compares what the source file claims about a person against the voter file, field by
 * named field. Runs of whitespace are collapsed on the claimed value before comparing; the
 * name also ignores case, a trailing period and the voter's suffix (see `nameMatches`).
 */
export function findDiscrepancies(
  claimed: RosterClaimedVoter,
  existingRecord: VoterRecord,
): Discrepancy {
  const discrepancies: Discrepancy = {};
  for (const field of DISCREPENCY_FIELDS) {
    const claimedValue = claimed[field.claimedField]
      ?.split(" ")
      .filter((part) => part !== "")
      .join(" ");
    const existingValue =
      typeof field.existingField === "string"
        ? existingRecord[field.existingField]
        : field.existingField(existingRecord);
    const matches =
      "matches" in field
        ? field.matches(claimedValue ?? "", existingRecord)
        : claimedValue === existingValue;
    if (!matches) {
      discrepancies[field.discrepancyKey] = {
        incoming: claimedValue ?? "",
        existing: existingValue ?? "",
      };
    }
  }

  return discrepancies;
}

export const fetchFilteredDataSchema = z.object({
  searchQuery: z.array(searchQueryFieldSchema),
  pageSize: z.number().int().min(1).max(100),
  page: z.number().int().min(1),
  /**
   * Add each voter's `activeCommittee`, `pendingCommittees` and `homeCommittee`, still gated by the
   * real role. Only the record search page asks; other callers skip the lookup.
   */
  includeCommittee: z.boolean().optional(),
});

export type FetchFilteredDataRequest = z.infer<typeof fetchFilteredDataSchema>;

// const partyCodes = [
//   "BLK",
//   "CON",
//   "IND",
//   "LBT",
//   "GRE",
//   "DEM",
//   "REP",
//   "OTH",
//   "WEP",
//   "SAM",
//   "WOR",
// ] as const;

// const allowedParties = ["Democratic", "Custom"];
