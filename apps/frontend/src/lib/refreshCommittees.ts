import type { SearchQueryField } from "@voter-file-tool/shared-validators";
import type {
  RecordSearchCommittees,
  RecordSearchResult,
} from "~/lib/recordSearch";

type RefreshRequest = {
  searchQuery: SearchQueryField[];
  pageSize: number;
  /** How many pages are loaded. */
  pages: number;
  includeCommittee: boolean;
  signal: AbortSignal;
};

/** The session has ended, or its role may no longer search. */
export class SearchAccessLostError extends Error {}

/** Fetches a search's loaded pages again. One at a time, as each is a heavy query. */
export async function fetchLoadedPages({
  searchQuery,
  pageSize,
  pages,
  includeCommittee,
  signal,
}: RefreshRequest): Promise<RecordSearchResult[]> {
  const records: RecordSearchResult[] = [];
  for (let page = 1; page <= pages; page++) {
    const response = await fetch("/api/fetchFilteredData", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ searchQuery, pageSize, page, includeCommittee }),
      signal,
    });
    if (response.status === 401 || response.status === 403) {
      throw new SearchAccessLostError();
    }
    if (!response.ok) throw new Error(`Refresh failed: ${response.status}`);
    const body = (await response.json()) as { data: RecordSearchResult[] };
    records.push(...body.data);
  }
  return records;
}

/**
 * `records` with the committee fields from `fresh`, matched by `VRCNUM`; a field `fresh` doesn't
 * have is cleared. Rows keep their order, and a voter missing from `fresh` stays as it was.
 */
export function withFreshCommittees(
  records: RecordSearchResult[],
  fresh: RecordSearchResult[],
): RecordSearchResult[] {
  const byId = new Map(fresh.map((record) => [record.VRCNUM, record]));
  return records.map((record) => {
    const match = byId.get(record.VRCNUM);
    if (!match) return record;
    // Every key is required, so a new committee field can't be left out.
    const committees: Record<keyof RecordSearchCommittees, unknown> &
      RecordSearchCommittees = {
      activeCommittee: match.activeCommittee,
      pendingCommittees: match.pendingCommittees,
      homeCommittee: match.homeCommittee,
    };
    return { ...record, ...committees };
  });
}
