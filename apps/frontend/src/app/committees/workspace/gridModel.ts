/**
 * Pure grid model for the committees workspace: filtering, town grouping, and
 * reconciling URL filters/selection against what the caller can actually see.
 * No vacancy/weight math lives here — rows are the server's `EdRollup`s and
 * section counts fold them with the shared `summarizeEdRollups`.
 */
import { hasLegDistrict } from "@voter-file-tool/shared-validators";
import { summarizeEdRollups } from "~/lib/summarizeEdRollups";
import type {
  EdRollup,
  RosterFilters,
  RosterSummary,
} from "~/lib/validations/committee";

/** Filters the grid applies. `town`, `ld` and `onlyPending` live in the URL; the rest are local. */
export type CommitteeGridFilters = {
  town: string | null;
  ld: number | null;
  /** ED number (exact) or part of a town name. */
  query: string;
  onlyOpenSeats: boolean;
  onlyPending: boolean;
  onlyMissingWeight: boolean;
};

export const EMPTY_GRID_FILTERS: CommitteeGridFilters = {
  town: null,
  ld: null,
  query: "",
  onlyOpenSeats: false,
  onlyPending: false,
  onlyMissingWeight: false,
};

export type CommitteeTownGroup = {
  town: string;
  rollups: EdRollup[];
  summary: RosterSummary;
  /** True when the town's visible committees span more than one LD. */
  multipleLegDistricts: boolean;
};

/** "NORTH CHILI" → "North Chili" for display; the stored value stays uppercase. */
export function formatTownName(town: string): string {
  return town.toLowerCase().replace(/(^|[\s'-])\w/g, (m) => m.toUpperCase());
}

export function openSeats(rollup: EdRollup): number {
  return Math.max(0, rollup.totalSeats - rollup.filled);
}

function matchesQuery(rollup: EdRollup, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  if (/^\d+$/.test(q)) return rollup.electionDistrict === Number(q);
  return rollup.cityTown.toLowerCase().includes(q);
}

/**
 * `linkedCommitteeId` is the committee the URL names. The Pending filter never hides it: its last
 * pending item can be decided after the URL was written, and the link must not then open another.
 */
export function filterRollups(
  rollups: EdRollup[],
  filters: CommitteeGridFilters,
  linkedCommitteeId: number | null = null,
): EdRollup[] {
  return rollups.filter(
    (r) =>
      (filters.town === null || r.cityTown === filters.town) &&
      (filters.ld === null || r.legDistrict === filters.ld) &&
      matchesQuery(r, filters.query) &&
      (!filters.onlyOpenSeats || openSeats(r) > 0) &&
      (!filters.onlyPending ||
        r.pendingCount > 0 ||
        r.committeeListId === linkedCommitteeId) &&
      (!filters.onlyMissingWeight || r.missingWeightSeatNumbers.length > 0),
  );
}

/** Groups rollups by town, preserving the server's (town, LD, ED) order. */
export function groupRollupsByTown(rollups: EdRollup[]): CommitteeTownGroup[] {
  const byTown = new Map<string, EdRollup[]>();
  for (const r of rollups) {
    const group = byTown.get(r.cityTown);
    if (group) group.push(r);
    else byTown.set(r.cityTown, [r]);
  }
  return Array.from(byTown, ([town, group]) => ({
    town,
    rollups: group,
    summary: summarizeEdRollups(group),
    multipleLegDistricts: new Set(group.map((r) => r.legDistrict)).size > 1,
  }));
}

/**
 * LDs offered for a town (all LDs in scope when no town is chosen). Committees
 * without a district add none, so their town is the narrowest choice.
 */
export function legDistrictsForTown(
  filters: RosterFilters,
  town: string | null,
): number[] {
  const lds = new Set<number>();
  for (const pair of filters.legDistricts) {
    if (!hasLegDistrict(pair)) continue;
    if (town === null || pair.cityTown === town) lds.add(pair.legDistrict);
  }
  return Array.from(lds).sort((a, b) => a - b);
}

/**
 * Which committee is open. `chosen` is the URL's committee, if this view can show it: the List
 * shows only `visible` rows, while the map hides nothing. `byDefault` is what desktop opens when
 * nothing is chosen. `notFound` means the URL names a committee that isn't in `rollups`: nothing opens
 * by default then, so nobody acts on a committee the link didn't name. Trust it only once `rollups`
 * is the whole grid. The server's first view and the workspace must both use this, or the page
 * arrives with the wrong committee's detail.
 */
export function committeeToOpen({
  committeeId,
  committeeUnreadable,
  onMap,
  rollups,
  visible,
}: {
  committeeId: number | null;
  committeeUnreadable: boolean;
  onMap: boolean;
  rollups: EdRollup[];
  visible: EdRollup[];
}): {
  chosen: EdRollup | null;
  byDefault: EdRollup | null;
  notFound: boolean;
} {
  const candidates = onMap ? rollups : visible;
  const notFound =
    committeeUnreadable ||
    (committeeId !== null &&
      !rollups.some((r) => r.committeeListId === committeeId));
  return {
    chosen:
      committeeId === null
        ? null
        : (candidates.find((r) => r.committeeListId === committeeId) ?? null),
    byDefault: onMap || notFound ? null : (visible[0] ?? null),
    notFound,
  };
}

/** The URL's town and LD, each ignored (null) when outside the caller's scope. */
export function scopedUrlFilters(
  url: { town: string | null; ld: number | null },
  scope: RosterFilters,
): { town: string | null; ld: number | null } {
  const town =
    url.town !== null && scope.towns.includes(url.town) ? url.town : null;
  const ld =
    url.ld !== null && legDistrictsForTown(scope, town).includes(url.ld)
      ? url.ld
      : null;
  return { town, ld };
}

/**
 * The town and LD a report started from the workspace begins on (reports go
 * by LD, so an ED gives its LD): the committee the user chose, else the town
 * and LD filters, else the committee the desktop view shows by default. Null
 * when nothing narrows the list.
 */
export function reportScopeOnScreen({
  selected,
  chosen,
  town,
  ld,
  visible,
}: {
  /** The committee in the detail pane. */
  selected: EdRollup | null;
  /** Whether the user picked it, rather than it being the first row. */
  chosen: boolean;
  town: string | null;
  ld: number | null;
  visible: EdRollup[];
}): { cityTown: string; legDistrict: number | null } | null {
  if (selected && (chosen || town === null)) {
    return { cityTown: selected.cityTown, legDistrict: selected.legDistrict };
  }
  const cityTown =
    town ?? (ld !== null ? (visible[0]?.cityTown ?? null) : null);
  return cityTown === null ? null : { cityTown, legDistrict: ld };
}

/**
 * Corrections that bring URL state back inside what the caller can see, once
 * the whole grid has loaded: a town or LD outside the caller's scope is
 * dropped, and a committee that is not among the `selectable` rows (on the
 * List, the visible ones) is cleared. Returns null when nothing needs to change.
 */
export function reconcileUrlState(
  url: { committeeId: number | null; town: string | null; ld: number | null },
  scope: RosterFilters,
  selectable: EdRollup[],
): { committee?: null; town?: null; ld?: null } | null {
  const patch: { committee?: null; town?: null; ld?: null } = {};
  const { town, ld } = scopedUrlFilters(url, scope);
  if (town !== url.town) patch.town = null;
  if (ld !== url.ld) patch.ld = null;
  if (
    url.committeeId !== null &&
    !selectable.some((r) => r.committeeListId === url.committeeId)
  ) {
    patch.committee = null;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * What to change so `target` shows in the grid, for opening a committee from
 * outside the grid (member search). Nothing when the current filters already
 * show it. Otherwise the local filters reset, the Pending filter is dropped,
 * and so is a town or LD that excludes it (LD alone when the town already matches). `rollup` is the
 * target's grid row when loaded; without it the local and Pending filters are
 * cleared to be safe.
 */
export function filtersToReveal(
  target: { cityTown: string; legDistrict: number },
  rollup: EdRollup | undefined,
  filters: CommitteeGridFilters,
): { town?: null; ld?: null; filter?: null; resetLocal: boolean } {
  const townExcludes = filters.town !== null && filters.town !== target.cityTown;
  const ldExcludes =
    townExcludes || (filters.ld !== null && filters.ld !== target.legDistrict);
  const shown =
    rollup !== undefined && filterRollups([rollup], filters).length > 0;
  if (shown) return { resetLocal: false };
  return {
    ...(townExcludes ? { town: null } : {}),
    ...(ldExcludes && filters.ld !== null ? { ld: null } : {}),
    ...(filters.onlyPending ? { filter: null } : {}),
    resetLocal: true,
  };
}
