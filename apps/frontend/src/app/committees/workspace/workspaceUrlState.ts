/**
 * URL state for the committees workspace (plan §6 "URL State"):
 *
 *   /committees?committee=123&tab=roster&town=WHEATLAND&ld=3&filter=pending&view=map
 *
 * Pure helpers only: parsing tolerates junk (an invalid value reads as absent,
 * though an invalid committee is flagged, so another isn't opened in its place),
 * and `buildWorkspaceHref` applies a patch on top of the current params so
 * unrelated params survive every write.
 */

export const WORKSPACE_TABS = ["roster", "pending", "seats", "history"] as const;
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];
export const DEFAULT_WORKSPACE_TAB: WorkspaceTab = "roster";

export type WorkspaceView = "list" | "map";

export type WorkspaceUrlState = {
  /** `committeeListId`, or null when absent or not a positive integer. */
  committeeId: number | null;
  /** The URL names a committee, but not by anything that could be an id. */
  committeeUnreadable: boolean;
  tab: WorkspaceTab;
  town: string | null;
  ld: number | null;
  /** `filter=pending`: only committees with pending items. */
  onlyPending: boolean;
  /** What the URL asks for. Not everyone who opens it can see the map. */
  view: WorkspaceView;
  /**
   * LTED code of any one ED in the chosen connected empty area. Areas split and merge as seats
   * fill, so they have no lasting id of their own.
   */
  emptyArea: number | null;
};

/** Patch for `buildWorkspaceHref`: null removes a param, undefined leaves it alone. */
export type WorkspaceUrlPatch = {
  committee?: number | null;
  tab?: WorkspaceTab | null;
  town?: string | null;
  ld?: number | null;
  filter?: "pending" | null;
  /** Null for the List, which has no param. */
  view?: "map" | null;
  emptyArea?: number | null;
};

type ReadableParams = Pick<URLSearchParams, "get">;

function positiveInt(raw: string | null): number | null {
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function isWorkspaceTab(value: string | null): value is WorkspaceTab {
  return (WORKSPACE_TABS as readonly string[]).includes(value ?? "");
}

export function parseWorkspaceUrlState(
  params: ReadableParams | null,
): WorkspaceUrlState {
  const tab = params?.get("tab") ?? null;
  const town = params?.get("town")?.trim() ?? "";
  const committee = params?.get("committee")?.trim() ?? "";
  const committeeId = positiveInt(committee);
  return {
    committeeId,
    committeeUnreadable: committee !== "" && committeeId === null,
    tab: isWorkspaceTab(tab) ? tab : DEFAULT_WORKSPACE_TAB,
    town: town === "" ? null : town,
    ld: positiveInt(params?.get("ld") ?? null),
    onlyPending: params?.get("filter") === "pending",
    view: params?.get("view") === "map" ? "map" : "list",
    emptyArea: positiveInt(params?.get("emptyArea") ?? null),
  };
}

const PATCH_KEYS = [
  "committee",
  "tab",
  "town",
  "ld",
  "filter",
  "view",
  "emptyArea",
] as const;

export function buildWorkspaceHref(
  pathname: string,
  current: URLSearchParams,
  patch: WorkspaceUrlPatch,
): string {
  const next = new URLSearchParams(current.toString());
  for (const key of PATCH_KEYS) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (value === undefined) continue;
    if (value === null || value === "") next.delete(key);
    else next.set(key, String(value));
  }
  const query = next.toString();
  return query ? `${pathname}?${query}` : pathname;
}
