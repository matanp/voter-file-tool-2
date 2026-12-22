import type { SearchQueryField } from "@voter-file-tool/shared-validators";
import type { RecordSearchResult } from "~/lib/recordSearch";
import { SEARCH_FIELDS } from "~/lib/constants/searchFields";
import { addIdsIfMissing, generateId } from "~/lib/searchHelpers";
import type { SearchMode } from "~/lib/useSearchModePreference";
import type { SearchField } from "~/types/searchFields";

/**
 * The last submitted record search, kept so Back and Forward to Voters can show it again.
 *
 * It holds voters' details, so it lives only in this module's memory: a reload or a new tab starts
 * without it. `history.state` gets nothing but a random id, which ties the search to the history
 * entry it was run on. `SavedRecordSearchGuard` drops it when the user or their role changes.
 */
export type SavedRecordSearch = {
  id: string;
  /** The submitted form rows, as they are: JSON would turn their dates into strings. */
  rows: SearchField[];
  query: SearchQueryField[];
  mode: SearchMode;
  /** Null until the search succeeds. */
  results: {
    records: RecordSearchResult[];
    totalRecords: number;
    /** How many pages `records` holds. */
    page: number;
  } | null;
  selectedId: string | null;
  scrollTop: number;
};

const HISTORY_STATE_KEY = "recordSearchId";

let saved: SavedRecordSearch | null = null;
// The id on the entry that Back or Forward last went to, until its page has opened.
let arrivedId: string | null = null;

const idIn = (state: unknown): string | null => {
  const id = (state as Record<string, unknown> | null)?.[HISTORY_STATE_KEY];
  return typeof id === "string" ? id : null;
};

/**
 * Notes the entry Back or Forward goes to. If Next has to fetch that page again (after a
 * `router.refresh()` anywhere), it replaces the entry's state, id included, before the page opens.
 */
export function noteHistoryArrival(state: unknown): void {
  arrivedId = idIn(state);
}

export function forgetHistoryArrival(): void {
  arrivedId = null;
}

/** Saves a search as it is submitted, in place of any other. Returns its id. */
export function saveRecordSearch(
  search: Pick<SavedRecordSearch, "rows" | "query" | "mode">,
): string {
  const id = generateId();
  saved = { ...search, id, results: null, selectedId: null, scrollTop: 0 };
  tagHistoryEntry(id);
  return id;
}

/**
 * Ties the current history entry to the saved search `id`. Next replaces the entry's state, and so
 * drops the tag, when a link leads to the page already showing, which stays as it was.
 */
export function tagHistoryEntry(id: string | null): void {
  if (saved?.id !== id) return;
  const state = window.history.state as Record<string, unknown> | null;
  if (idIn(state) === id) return;
  // Next's own fields have to stay in the state for Back to work.
  window.history.replaceState({ ...state, [HISTORY_STATE_KEY]: id }, "");
}

/** Updates the saved search, unless it has been replaced or cleared since. */
export function updateSavedRecordSearch(
  id: string | null,
  patch: Partial<
    Pick<SavedRecordSearch, "results" | "selectedId" | "scrollTop">
  >,
): void {
  if (saved && saved.id === id) saved = { ...saved, ...patch };
}

/**
 * The saved search, if it was run on the current history entry. Call it from an effect: while a
 * page is rendering, Next hasn't yet moved `history` to that page's entry.
 */
export function savedSearchForHistoryEntry(): SavedRecordSearch | null {
  const id = idIn(window.history.state) ?? arrivedId;
  arrivedId = null;
  if (!saved || saved.id !== id) return null;
  tagHistoryEntry(id);
  return saved;
}

export function clearSavedRecordSearch(): void {
  saved = null;
}

/**
 * Undoes `filterMeaningfulRows` for the form: puts back the empty sub-fields it dropped (such as
 * First name in a search by last name), so they can be filled in.
 */
export const restoreEmptySubFields = (rows: SearchField[]): SearchField[] =>
  rows.map((row) => {
    const template = SEARCH_FIELDS.find((field) => field.name === row.name);
    if (!row.compoundType || !template?.compoundType) return row;
    return addIdsIfMissing({
      ...row,
      fields: template.fields.map(
        (field) => row.fields.find((f) => f.name === field.name) ?? field,
      ),
    });
  });
