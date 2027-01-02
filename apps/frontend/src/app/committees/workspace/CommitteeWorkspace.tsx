"use client";
/**
 * Committee Operations Workspace (plan §6), rendered by `committees/page.tsx`.
 * Owns only: filters, the selected committee id, the selected tab, the open
 * action (the action drawer, plan §8), and loading/error coordination.
 *
 * URL is the source of truth for `committee`, `tab`, `town`, `ld`, `filter`, and `view`:
 * - committee selection pushes a history entry (back/forward moves between
 *   committees); filter and tab changes replace it. Both go through
 *   `window.history`, which Next syncs with `useSearchParams`, not the router:
 *   a router navigation re-runs the page on the server, and its grid query.
 * - a committee in the URL is restored if visible. Once the whole grid has
 *   loaded, one that the filters hide is cleared (`filter=pending` hides it only
 *   when the user switches it on); one that isn't in the grid
 *   stays in the URL, and the workspace says it wasn't found and opens nothing
 *   until the user chooses.
 * - when the URL names no committee, desktop selects the first visible row
 *   (without writing it to the URL) and mobile shows the list.
 * - a town/LD outside the caller's scope is cleared once scope is known.
 * - when the caller's whole scope is one (town, LD), as for most Leaders, it
 *   starts applied. It hides nothing, so this needs no role check.
 *
 * Map view (`view=map`): for Admins, by acting privilege, when the term has a
 * boundary file; anyone else gets the List. It differs from the List:
 * - town and LD set the zoom and hide nothing, so any committee in scope stays
 *   open, and nothing opens unless the user picks it.
 * - zooming, closing a committee and switching view each push a history entry,
 *   so Back undoes one step.
 * - choosing a connected empty area zooms to it (`emptyArea`) instead of to a
 *   town and LD.
 * - below `md` no map is drawn: the summary takes the list's place.
 * - a Developer can have the map drawn over streets (`map/streets/`, a
 *   prototype), at any width.
 *
 * First view: the grid and the first committee's detail come with the page
 * (`seed`, built by `loadWorkspaceSeed`), so it makes no API call.
 *
 * Detail: the selected committee loads from the detail endpoint
 * (`useCommitteeDetail`, which aborts and ignores stale requests). Desktop
 * shows list and detail side by side (`ListDetailLayout`, whose toggle
 * collapses the list); below `md` the `committee` param switches list ↔ detail,
 * and a committee that wasn't found leaves the list showing.
 */
import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { PrivilegeLevel } from "@prisma/client";
import { hasLegDistrict } from "@voter-file-tool/shared-validators";

import type {
  CommitteeDetailResponse,
  EdRollup,
  MemberSearchHit,
} from "~/lib/validations/committee";
import { ListDetailLayout } from "~/components/layout/ListDetailLayout";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { hasPrivilegeFor } from "~/lib/utils";
import type { CommitteeAction, CommitteeActionHandler } from "./committeeAction";
import { CommitteeDetailPane } from "./CommitteeDetailPane";
import { CommitteeActionDrawer } from "./drawer/CommitteeActionDrawer";
import { CommitteeEmptyScope } from "./CommitteeEmptyScope";
import { CommitteeGridPane } from "./CommitteeGridPane";
import { CommitteeWorkspaceHeader } from "./CommitteeWorkspaceHeader";
import {
  committeeToOpen,
  EMPTY_GRID_FILTERS,
  filterRollups,
  filtersToReveal,
  groupRollupsByTown,
  legDistrictsForTown,
  reconcileUrlState,
  reportScopeOnScreen,
  scopedUrlFilters,
  type CommitteeGridFilters,
} from "./gridModel";
import { CommitteeMap, type MapZoom } from "./map/CommitteeMap";
import {
  emptyAreaWith,
  findEmptyAreas,
  type EmptyArea,
} from "./map/emptyAreasModel";
import { ltedCode } from "~/lib/boundaries/boundaryFile";
import { MapSummary } from "./map/MapSummary";
import { OpenCommitteeBar } from "./map/OpenCommitteeBar";
import { TOWN_TABLE_HEADING_ID } from "./map/TownTable";
import { StreetsSwitch, useStreetsSwitch } from "./map/streets/streetsSwitch";
import { useBoundaryFile } from "./map/useBoundaryFile";
import { useExpandedEds } from "./map/useExpandedEds";
import { useLeaderCoverage } from "./map/useLeaderCoverage";
import { useTownTableView } from "./map/useTownTableView";
import { VIEW_SWITCH_ID, ViewSwitch } from "./map/ViewSwitch";
import { useCommitteeDetail } from "./useCommitteeDetail";
import { useCommitteeGridData } from "./useCommitteeGridData";
import {
  LinkedCommitteeAnnouncer,
  LinkedCommitteeNotFound,
} from "./LinkedCommitteeNotFound";
import { useGridRefresh } from "./useGridRefresh";
import { rosterRowKey } from "./tabs/roster/rowActions";
import { useMemberSearch } from "./useMemberSearch";
import { settledDetail, type CommitteeWorkspaceSeed } from "./workspaceSeed";
import {
  buildWorkspaceHref,
  parseWorkspaceUrlState,
  type WorkspaceTab,
  type WorkspaceUrlPatch,
  type WorkspaceView,
} from "./workspaceUrlState";

export type CommitteeWorkspaceProps = {
  /** Active term label for the header. */
  termLabel: string;
  /** `CommitteeTerm.boundaryFile`. Without one there is no map view, and no switch. */
  boundaryFile?: string | null;
  /**
   * The first view's data. Null when the server couldn't load it: the grid and
   * detail then load from the API. Later values are ignored.
   */
  seed?: CommitteeWorkspaceSeed | null;
};

/**
 * Seeds a workspace has already shown. Browser Back to this page can remount it
 * with the payload Next kept from the first visit, which may predate the user's
 * own changes, so a seed is used once and a remount loads fresh data.
 */
const usedSeeds = new WeakSet<CommitteeWorkspaceSeed>();

const DETAIL_PANE_ID = "committee-detail-pane";
const LIST_PANE_PREFIX = "committee-list";
/** How long a completed action waits for the refreshed detail before closing anyway. */
export const COMPLETION_REFRESH_WAIT_MS = 12_000;

/** The committee's `h2` (script-focusable): where focus goes when its row is gone. */
const focusDetailHeading = () =>
  document.querySelector<HTMLElement>(
    `#${DETAIL_PANE_ID} [data-committee-heading]`,
  );

const focusViewSwitch = () =>
  document
    .querySelector<HTMLElement>(`#${VIEW_SWITCH_ID} [aria-pressed="true"]`)
    ?.focus();

type Focusable = HTMLElement | SVGElement;

/** Null when nothing has focus, which the DOM reports as `<body>`. */
function focusedElement(): Focusable | null {
  const active = document.activeElement;
  if (active === document.body) return null;
  return active instanceof HTMLElement || active instanceof SVGElement
    ? active
    : null;
}

/** Scrolls only the list: `scrollIntoView` could move the page too. */
function scrollListTo(row: HTMLElement) {
  const list = row.closest<HTMLElement>(".overflow-y-auto");
  if (!list) return;
  list.scrollTop +=
    row.getBoundingClientRect().top -
    list.getBoundingClientRect().top -
    list.clientHeight / 2;
}

type LocalFilters = Pick<
  CommitteeGridFilters,
  "query" | "onlyOpenSeats" | "onlyMissingWeight"
>;

export function CommitteeWorkspace({
  termLabel,
  boundaryFile = null,
  seed = null,
}: CommitteeWorkspaceProps) {
  const pathname = usePathname() ?? "/committees";
  const searchParams = useSearchParams();
  const isDesktop = useIsDesktop();
  const [firstView] = useState(() =>
    seed !== null && !usedSeeds.has(seed)
      ? {
          grid: seed.grid,
          detail: seed.detail ? settledDetail(seed.detail) : null,
        }
      : { grid: null, detail: null },
  );
  useEffect(() => {
    if (seed !== null) usedSeeds.add(seed);
  }, [seed]);
  const rawGrid = useCommitteeGridData(firstView.grid);

  const url = parseWorkspaceUrlState(searchParams);
  const { actingPrivilege } = useContext(GlobalContext);
  const mapFile =
    boundaryFile && hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Admin)
      ? boundaryFile
      : null;
  const onMap = mapFile !== null && url.view === "map";
  const { coverage, retry: retryCoverage } = useLeaderCoverage(onMap);
  const { boundaries, retry: retryBoundaries } = useBoundaryFile(
    onMap ? mapFile : null,
  );
  const expandedEds = useExpandedEds();
  const streets = useStreetsSwitch();
  const showStreets = streets?.on === true;

  // --- URL writes ----------------------------------------------------------
  // Writes build on the latest params we know of — including writes whose
  // echo through useSearchParams has not landed yet — so two writes in one
  // commit (e.g. the single-scope shortcut and a recovery) do not clobber each other.
  const latestParams = useRef(new URLSearchParams(searchParams?.toString()));
  useEffect(() => {
    latestParams.current = new URLSearchParams(searchParams?.toString());
  }, [searchParams]);

  const writeUrl = useCallback(
    (patch: WorkspaceUrlPatch, mode: "push" | "replace") => {
      const href = buildWorkspaceHref(pathname, latestParams.current, patch);
      latestParams.current = new URL(href, "http://workspace.local").searchParams;
      if (mode === "push") window.history.pushState(null, "", href);
      else window.history.replaceState(null, "", href);
    },
    [pathname],
  );

  // --- Filters -------------------------------------------------------------
  const [localFilters, setLocalFilters] = useState<LocalFilters>(EMPTY_GRID_FILTERS);
  // Cross-pane refresh after a detail mutation (see useGridRefresh).
  const { grid, refresh: refreshGrid, keepSelectedVisible } = useGridRefresh(
    rawGrid,
    JSON.stringify([
      url.committeeId,
      url.town,
      url.ld,
      url.onlyPending,
      localFilters,
    ]),
  );
  const scope = grid.scopeFilters;

  // Single-scope shortcut: once, on arrival without town/LD filters, so the user
  // can still clear them. Decided from the loaded scope, so it also works when
  // the grid came from the API.
  const singleScopeChecked = useRef(false);
  useEffect(() => {
    if (!scope || singleScopeChecked.current) return;
    singleScopeChecked.current = true;
    // The pairs are distinct, so one pair is the whole scope.
    const [only, ...others] = scope.legDistricts;
    if (only && others.length === 0 && url.town === null && url.ld === null) {
      writeUrl(
        {
          town: only.cityTown,
          ld: hasLegDistrict(only) ? only.legDistrict : null,
        },
        "replace",
      );
    }
  }, [scope, url.town, url.ld, writeUrl]);

  // URL filters outside the caller's scope are ignored now and cleared below.
  const { town, ld } = scope
    ? scopedUrlFilters(url, scope)
    : { town: url.town, ld: url.ld };
  const { onlyPending } = url;
  const filters = useMemo<CommitteeGridFilters>(
    () => ({ ...localFilters, onlyPending, town, ld }),
    [localFilters, onlyPending, town, ld],
  );
  const townTableView = useTownTableView({ town, ld });
  // The map unmounts on the List and during a member search, so this lives here.
  const [markCoverage, setMarkCoverage] = useState(false);
  const ldOptions = useMemo(
    () => (scope ? legDistrictsForTown(scope, town) : []),
    [scope, town],
  );

  const visible = useMemo(
    () =>
      keepSelectedVisible(
        filterRollups(grid.rollups, filters, url.committeeId),
      ),
    [grid.rollups, filters, url.committeeId, keepSelectedVisible],
  );
  const groups = useMemo(() => groupRollupsByTown(visible), [visible]);

  const matching = useMemo(
    () =>
      new Set(
        filterRollups(grid.rollups, {
          ...filters,
          town: null,
          ld: null,
        }).map((r) => r.committeeListId),
      ),
    [grid.rollups, filters],
  );

  // --- Selection -----------------------------------------------------------
  const gridComplete = grid.status === "ready";
  const selectable = onMap ? grid.rollups : visible;
  const {
    chosen: urlCommittee,
    byDefault,
    notFound,
  } = committeeToOpen({
    committeeId: url.committeeId,
    committeeUnreadable: url.committeeUnreadable,
    onMap,
    rollups: grid.rollups,
    visible,
  });
  // A URL committee is kept while the grid is still loading (it may be on a
  // later page); once complete, only a selectable one counts.
  const urlSelectionHolds =
    url.committeeId !== null && (urlCommittee !== null || !gridComplete);
  const selectedCommitteeId = urlSelectionHolds
    ? url.committeeId
    : isDesktop
      ? (byDefault?.committeeListId ?? null)
      : null;
  const selectedCommittee =
    selectable.find((r) => r.committeeListId === selectedCommitteeId) ?? null;

  /** Loosens the local filters if they hide `row`; returns the URL filters to drop. */
  const revealInList = useCallback(
    (row: EdRollup) => {
      const { resetLocal, ...urlPatch } = filtersToReveal(row, row, filters);
      if (resetLocal) setLocalFilters(EMPTY_GRID_FILTERS);
      return urlPatch;
    },
    [filters],
  );

  // Leaving the map for the List, by the switch or by Back, keeps the open
  // committee: it is revealed if the List's filters hide it, then scrolled to.
  // Runs before the recovery below, which would otherwise close it.
  const wasOnMap = useRef(onMap);
  const showInList = useRef<number | null>(null);
  useEffect(() => {
    if (wasOnMap.current && !onMap) showInList.current = url.committeeId;
    wasOnMap.current = onMap;
    if (onMap || showInList.current !== url.committeeId) {
      showInList.current = null;
    }
    const id = showInList.current;
    if (id === null) return;
    const row = grid.rollups.find((r) => r.committeeListId === id);
    if (row && !visible.includes(row)) {
      const urlPatch = revealInList(row);
      if (Object.keys(urlPatch).length > 0) writeUrl(urlPatch, "replace");
      return;
    }
    showInList.current = null;
    const element = document.querySelector<HTMLElement>(
      `[data-committee-id="${id}"]`,
    );
    if (element) scrollListTo(element);
  }, [onMap, url.committeeId, grid.rollups, visible, revealInList, writeUrl]);

  // Invalid-selection recovery: decide against the full scope only.
  useEffect(() => {
    if (!gridComplete || !scope || showInList.current !== null) return;
    const patch = reconcileUrlState(
      {
        // Left in the URL, so the message stays until a committee is chosen.
        committeeId: notFound ? null : url.committeeId,
        town: url.town,
        ld: url.ld,
      },
      scope,
      selectable,
    );
    if (patch) writeUrl(patch, "replace");
  }, [
    gridComplete,
    scope,
    notFound,
    url.committeeId,
    url.town,
    url.ld,
    selectable,
    writeUrl,
  ]);

  // --- Connected empty areas -------------------------------------------------
  // `summary` counts every committee, so this also holds while a refresh that
  // failed is showing the last complete grid.
  const hasEveryCommittee =
    gridComplete || grid.summary?.edCount === grid.rollups.length;
  const borders = boundaries.status === "ready" ? boundaries.file : null;
  const emptyAreas = useMemo(
    () =>
      hasEveryCommittee && borders !== null
        ? findEmptyAreas(grid.rollups, borders)
        : null,
    [hasEveryCommittee, borders, grid.rollups],
  );
  const chosenArea =
    emptyAreas !== null && url.emptyArea !== null
      ? emptyAreaWith(emptyAreas, url.emptyArea)
      : null;
  const outlinedEds = useMemo(
    () => chosenArea && new Set(chosenArea.committees.map(ltedCode)),
    [chosenArea],
  );
  const staleArea =
    onMap && emptyAreas !== null && url.emptyArea !== null && chosenArea === null;
  useEffect(() => {
    if (staleArea) writeUrl({ emptyArea: null }, "replace");
  }, [staleArea, writeUrl]);

  const [memberQuery, setMemberQuery] = useState("");

  // --- Focus on the map --------------------------------------------------------
  // Opening a committee hides the summary, and the search results if it came
  // from there. Focus on either moves to the committee; focus on the map stays.
  const openedFrom = useRef<Focusable | null>(null);
  const focusOnceOpen = useRef<number | null>(null);
  const noteOpening = useCallback(
    (committeeListId: number, opener: Focusable | null) => {
      openedFrom.current = opener;
      focusOnceOpen.current = committeeListId;
    },
    [],
  );
  useEffect(() => {
    if (focusOnceOpen.current === null) return;
    if (focusOnceOpen.current !== selectedCommitteeId) return;
    focusOnceOpen.current = null;
    const listPane = document.getElementById(`${LIST_PANE_PREFIX}-pane`);
    if (!listPane?.contains(document.activeElement)) {
      focusDetailHeading()?.focus();
    }
  }, [selectedCommitteeId, memberQuery]);

  const selectCommittee = useCallback(
    (committeeListId: number) => {
      if (committeeListId === url.committeeId) return;
      if (onMap) {
        noteOpening(committeeListId, focusedElement());
        setMemberQuery("");
      }
      writeUrl({ committee: committeeListId }, "push");
    },
    [onMap, noteOpening, url.committeeId, writeUrl],
  );

  const focusOnceClosed = useRef(false);
  const closeOnMap = useCallback(() => {
    focusOnceClosed.current = true;
    writeUrl({ committee: null }, "push");
  }, [writeUrl]);
  useEffect(() => {
    if (!focusOnceClosed.current || selectedCommitteeId !== null) return;
    focusOnceClosed.current = false;
    // Focusing the opener does nothing if it is gone, or hidden with its pane.
    const opener = openedFrom.current;
    opener?.focus();
    if (opener === null || document.activeElement !== opener) {
      document.getElementById(TOWN_TABLE_HEADING_ID)?.focus();
    }
  }, [selectedCommitteeId]);

  const setOnlyPending = useCallback(
    (on: boolean) => {
      const closes = on && !onMap && urlCommittee?.pendingCount === 0;
      writeUrl(
        {
          filter: on ? "pending" : null,
          ...(closes ? { committee: null } : {}),
        },
        "replace",
      );
    },
    [onMap, urlCommittee, writeUrl],
  );

  // --- Zoom and view -----------------------------------------------------------
  // Choosing a town or LD replaces a chosen empty area.
  const zoomTo = useCallback(
    (next: MapZoom) => {
      if (
        next.town === url.town &&
        next.ld === url.ld &&
        url.emptyArea === null
      ) {
        return;
      }
      writeUrl({ ...next, emptyArea: null }, onMap ? "push" : "replace");
    },
    [onMap, url.town, url.ld, url.emptyArea, writeUrl],
  );

  const chooseArea = useCallback(
    (area: EmptyArea | null) => {
      const first = area?.committees[0];
      writeUrl(
        { town: null, ld: null, emptyArea: first ? ltedCode(first) : null },
        "push",
      );
    },
    [writeUrl],
  );

  const setView = useCallback(
    (view: WorkspaceView) => {
      // Search results would otherwise go on covering the view just asked for.
      setMemberQuery("");
      if (view === (onMap ? "map" : "list")) return;
      if (view === "map") {
        writeUrl({ view: "map" }, "push");
        return;
      }
      writeUrl(
        { view: null, ...(urlCommittee ? revealInList(urlCommittee) : {}) },
        "push",
      );
    },
    [onMap, urlCommittee, revealInList, writeUrl],
  );

  // Without a map there is nothing to zoom, so picking a place opens the List
  // there, with no filters left on, so it shows every committee the row counted.
  // The pressed button goes away, so focus moves to the switch.
  const focusSwitchOnList = useRef(false);
  const openListAt = useCallback(
    (area: MapZoom) => {
      focusSwitchOnList.current = true;
      setLocalFilters(EMPTY_GRID_FILTERS);
      writeUrl({ ...area, filter: null, view: null, emptyArea: null }, "push");
    },
    [writeUrl],
  );
  useEffect(() => {
    if (onMap || !focusSwitchOnList.current) return;
    focusSwitchOnList.current = false;
    focusViewSwitch();
  }, [onMap]);

  const setTab = useCallback(
    (tab: WorkspaceTab) => writeUrl({ tab }, "replace"),
    [writeUrl],
  );

  // --- Member name search (Leader and up, by acting privilege; the
  // endpoint enforces the real role and scope) --------------------------------
  const canSearchMembers = hasPrivilegeFor(
    actingPrivilege,
    PrivilegeLevel.Leader,
  );
  const { state: memberSearch, reload: reloadMemberSearch } = useMemberSearch(
    canSearchMembers ? memberQuery : "",
  );
  // Opens a hit's committee, first loosening any filter that would hide it
  // (the invalid-selection recovery would otherwise drop it).
  // A pending hit opens on Pending. An active one leaves Pending for the Roster,
  // where that member is, and otherwise keeps the tab.
  const openSearchHit = useCallback(
    (hit: MemberSearchHit) => {
      const tab: WorkspaceTab =
        hit.status === "pending"
          ? "pending"
          : url.tab === "pending"
            ? "roster"
            : url.tab;
      const tabPatch = tab === url.tab ? {} : { tab };
      if (onMap) {
        // The results cover the map, so close them, and zoom out if the
        // committee is outside the zoom. Filters hide nothing here.
        noteOpening(
          hit.committeeListId,
          document.querySelector<HTMLElement>(
            `#${LIST_PANE_PREFIX}-pane input[type="search"]`,
          ),
        );
        setMemberQuery("");
        const { resetLocal: _keepLocal, ...zoomOut } = filtersToReveal(
          hit,
          undefined,
          { ...EMPTY_GRID_FILTERS, town, ld },
        );
        if (
          hit.committeeListId === url.committeeId &&
          Object.keys(zoomOut).length === 0 &&
          url.emptyArea === null
        ) {
          if (tab !== url.tab) setTab(tab);
          return;
        }
        writeUrl(
          {
            committee: hit.committeeListId,
            emptyArea: null,
            ...zoomOut,
            ...tabPatch,
          },
          "push",
        );
        return;
      }
      const reveal = filtersToReveal(
        hit,
        grid.rollups.find((r) => r.committeeListId === hit.committeeListId),
        filters,
      );
      if (reveal.resetLocal) setLocalFilters(EMPTY_GRID_FILTERS);
      const { resetLocal: _resetLocal, ...urlPatch } = reveal;
      if (
        hit.committeeListId === url.committeeId &&
        Object.keys(urlPatch).length === 0
      ) {
        if (tab !== url.tab) setTab(tab);
        return;
      }
      writeUrl(
        { committee: hit.committeeListId, ...urlPatch, ...tabPatch },
        "push",
      );
    },
    [
      onMap,
      noteOpening,
      grid.rollups,
      filters,
      town,
      ld,
      url.committeeId,
      url.emptyArea,
      url.tab,
      setTab,
      writeUrl,
    ],
  );

  const tabHref = (tab: WorkspaceTab) =>
    buildWorkspaceHref(pathname, new URLSearchParams(searchParams?.toString()), {
      committee: selectedCommitteeId,
      tab,
    });

  // --- Detail ----------------------------------------------------------------
  const loadedDetail = useCommitteeDetail(
    selectedCommitteeId,
    firstView.detail,
  );
  // The detail endpoint can refuse the committee before the grid has loaded, or
  // when it failed to. Its own message would tell a Leader which ids exist.
  const linkNotFound =
    notFound &&
    (gridComplete ||
      (loadedDetail.status === "error" && loadedDetail.unavailable));
  const openCommitteeId = linkNotFound ? null : selectedCommitteeId;
  const showingDetailOnMobile = url.committeeId !== null && !linkNotFound;
  // A tab's `onRefresh` (and Retry) refreshes the detail, the grid row, and
  // member search, so a removed or resigned member leaves the results.
  const { reload: reloadDetail } = loadedDetail;
  const refreshDetailAndGrid = useCallback(() => {
    reloadDetail();
    refreshGrid(selectedCommitteeId);
    reloadMemberSearch();
  }, [reloadDetail, refreshGrid, selectedCommitteeId, reloadMemberSearch]);
  const detail = { ...loadedDetail, reload: refreshDetailAndGrid };

  // --- Action drawer -----------------------------------------------------------
  // Opened by a roster row action; on success it refreshes the detail, the
  // grid row, and member search (the same cross-pane refresh as a tab's
  // `onRefresh`), and never writes the URL, so selection, tab and filters stay put.
  const [openAction, setOpenAction] = useState<{
    action: CommitteeAction;
    returnFocusTo: HTMLElement | null;
  } | null>(null);
  const handleAction = useCallback<CommitteeActionHandler>(
    (action, returnFocusTo) =>
      setOpenAction({ action, returnFocusTo: returnFocusTo ?? null }),
    [],
  );
  const closeAction = useCallback(() => setOpenAction(null), []);
  // The drawer acts on the last detail that loaded, so a failed or slow
  // background refresh doesn't close it and lose a half-filled form. It does
  // close if the selection moves away underneath it (e.g. browser Back).
  const [lastLoadedDetail, setLastLoadedDetail] =
    useState<CommitteeDetailResponse | null>(null);
  const readyDetail =
    loadedDetail.status === "ready" ? loadedDetail.detail : null;
  if (readyDetail && readyDetail !== lastLoadedDetail) {
    setLastLoadedDetail(readyDetail);
  }
  const drawerDetail = readyDetail ?? lastLoadedDetail;
  const actionMatchesSelection =
    openAction !== null &&
    openAction.action.committee.committeeListId === selectedCommitteeId &&
    drawerDetail?.committee.committeeListId === selectedCommitteeId;
  useEffect(() => {
    if (openAction !== null && !actionMatchesSelection) setOpenAction(null);
  }, [openAction, actionMatchesSelection]);

  // A completed action waits for the refreshed detail (ticket 27), so the
  // drawer's toast, close and focus move happen once the roster is updated.
  // The refresh can replace the row's trigger (a seat filled or vacated swaps
  // its menu for an add button or back) or remove the row (removing an
  // unassigned member). Focus goes to the seat an Admin add filled, else the
  // trigger, else the same row's new control, else the committee heading.
  const pendingCompletion = useRef<{
    committeeListId: number | null;
    trigger: HTMLElement | null;
    seatedMemberId?: string;
    /** Resolves the drawer's wait; only the first call counts. */
    resolve: (focusTarget: HTMLElement | null) => void;
  } | null>(null);
  const completeAction = useCallback(
    (seatedMemberId?: string) => {
      const trigger = openAction?.returnFocusTo ?? null;
      refreshDetailAndGrid();
      return new Promise<HTMLElement | null>((resolve) => {
        pendingCompletion.current?.resolve(null);
        // A refresh that never answers mustn't hold the drawer on "Adding…":
        // after the wait it toasts and closes, and focus is still repaired
        // below once the refresh settles.
        const timer = window.setTimeout(() => resolve(null), COMPLETION_REFRESH_WAIT_MS);
        pendingCompletion.current = {
          committeeListId: selectedCommitteeId,
          trigger,
          seatedMemberId,
          resolve: (focusTarget) => {
            window.clearTimeout(timer);
            resolve(focusTarget);
          },
        };
      });
    },
    [openAction, refreshDetailAndGrid, selectedCommitteeId],
  );
  const detailSettled =
    loadedDetail.status === "error" ||
    (loadedDetail.status === "ready" && !loadedDetail.refreshing);
  useEffect(() => {
    const pending = pendingCompletion.current;
    if (!pending) return;
    // The selection moved on (e.g. browser Back): the drawer has closed, and
    // these rows aren't the committee the action came from.
    if (pending.committeeListId !== selectedCommitteeId) {
      pendingCompletion.current = null;
      pending.resolve(null);
      return;
    }
    if (!detailSettled) return;
    pendingCompletion.current = null;
    const rowControl = (key: string) =>
      document.querySelector<HTMLElement>(
        `#${DETAIL_PANE_ID} [data-row-action="${CSS.escape(key)}"]`,
      );
    const seatedRow =
      pending.seatedMemberId && loadedDetail.status === "ready"
        ? loadedDetail.detail.rows.find(
            (r) => r.occupant?.VRCNUM === pending.seatedMemberId,
          )
        : undefined;
    const triggerKey = pending.trigger?.dataset.rowAction;
    const target =
      (seatedRow ? rowControl(rosterRowKey(seatedRow)) : null) ??
      (pending.trigger?.isConnected ? pending.trigger : null) ??
      (triggerKey ? rowControl(triggerKey) : null) ??
      focusDetailHeading();
    pending.resolve(target);
    // An open drawer moves focus itself as it closes. If it was closed
    // mid-flight, focus went back to the trigger; if the refresh then removed
    // it, focus fell to <body>.
    const active = document.activeElement;
    if (openAction === null && (active === null || active === document.body)) {
      target?.focus();
    }
  }, [detailSettled, loadedDetail, openAction, selectedCommitteeId]);

  // Mobile Back: return to the list and put focus back on the row it came from,
  // or in the map view's summary, on whatever opened the committee.
  const returnFocusTo = useRef<number | null>(null);
  const backToList = useCallback(() => {
    returnFocusTo.current = url.committeeId;
    writeUrl({ committee: null }, "replace");
  }, [url.committeeId, writeUrl]);
  useEffect(() => {
    if (showingDetailOnMobile || returnFocusTo.current === null) return;
    const id = returnFocusTo.current;
    returnFocusTo.current = null;
    if (onMap) {
      if (openedFrom.current?.isConnected) openedFrom.current.focus();
      else focusViewSwitch();
      return;
    }
    document
      .querySelector<HTMLElement>(`[data-committee-id="${id}"]`)
      ?.focus();
  }, [showingDetailOnMobile, onMap]);

  const mapSummary = onMap && (
    <MapSummary
      committees={
        hasEveryCommittee
          ? "complete"
          : grid.status === "error"
            ? "failed"
            : "partial"
      }
      rollups={grid.rollups}
      coverage={coverage}
      onRetryCoverage={retryCoverage}
      zoom={{ town, ld }}
      view={townTableView}
      onPick={isDesktop ? zoomTo : openListAt}
      pickOpens={isDesktop ? "zoom" : "list"}
      emptyAreas={{
        areas:
          boundaries.status === "error"
            ? { status: "error" }
            : emptyAreas === null
              ? { status: "loading" }
              : { status: "ready", ...emptyAreas },
        onRetry: retryBoundaries,
        chosen: chosenArea,
        ...(isDesktop ? { onChoose: chooseArea } : {}),
        expanded: expandedEds,
        onSelectCommittee: selectCommittee,
      }}
    />
  );
  const mapLabel = isDesktop ? "Map" : "Summary";

  if (gridComplete && grid.rollups.length === 0) {
    return (
      <div className="flex h-[calc(100dvh-var(--app-bar-height))] max-sm:h-[calc(100dvh-var(--app-bar-height)-var(--toast-inset,0px))] w-full flex-col overflow-hidden">
        <CommitteeWorkspaceHeader
          termLabel={termLabel}
          summary={grid.summary}
          hasCommittees={false}
        />
        <CommitteeEmptyScope termLabel={termLabel} />
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-var(--app-bar-height))] max-sm:h-[calc(100dvh-var(--app-bar-height)-var(--toast-inset,0px))] w-full flex-col overflow-hidden">
      <LinkedCommitteeAnnouncer notFound={linkNotFound} />
      <CommitteeWorkspaceHeader
        termLabel={termLabel}
        summary={grid.summary}
        reportScope={reportScopeOnScreen({
          selected: selectedCommittee,
          chosen: urlCommittee !== null,
          town,
          ld,
          visible: onMap
            ? filterRollups(grid.rollups, { ...EMPTY_GRID_FILTERS, town, ld })
            : visible,
        })}
      />
      <ListDetailLayout
        idPrefix={LIST_PANE_PREFIX}
        listSize={onMap ? "wide" : "narrow"}
        listLabel={onMap ? `Committee ${mapLabel.toLowerCase()}` : "Committee list"}
        detailLabel={
          onMap && openCommitteeId === null
            ? "Committees by town"
            : "Committee detail"
        }
        detailId={DETAIL_PANE_ID}
        collapseLabel={onMap ? "Hide committee map" : "Hide committee list"}
        expandLabel={onMap ? "Show committee map" : "Show committee list"}
        showDetail={showingDetailOnMobile}
        list={({ collapseButtonProps }) => (
          <CommitteeGridPane
            notice={
              linkNotFound &&
              !isDesktop && <LinkedCommitteeNotFound placement="above" />
            }
            filters={{
              collapseButton: collapseButtonProps,
              layout: !onMap ? "stacked" : isDesktop ? "row" : "memberSearchOnly",
              towns: scope?.towns ?? [],
              legDistricts: ldOptions,
              value: filters,
              onTownChange: (next) => zoomTo({ town: next, ld: null }),
              onLegDistrictChange: (next) => zoomTo({ town, ld: next }),
              onOnlyPendingChange: setOnlyPending,
              onLocalChange: (patch) =>
                setLocalFilters((prev) => ({ ...prev, ...patch })),
            }}
            {...(canSearchMembers
              ? {
                  memberSearch: {
                    query: memberQuery,
                    onQueryChange: setMemberQuery,
                    state: memberSearch,
                    onOpen: openSearchHit,
                  },
                }
              : {})}
            groups={groups}
            selectedCommitteeId={selectedCommitteeId}
            onSelectCommittee={selectCommittee}
            status={grid.status}
            onRetry={grid.reload}
            viewSwitch={
              mapFile !== null && (
                <>
                  <ViewSwitch
                    view={onMap ? "map" : "list"}
                    mapLabel={mapLabel}
                    onChange={setView}
                  />
                  {onMap && streets && <StreetsSwitch {...streets} />}
                </>
              )
            }
            {...(onMap
              ? {
                  replaceRows: isDesktop || showStreets ? (
                    <CommitteeMap
                      boundaries={boundaries}
                      onRetryBoundaries={retryBoundaries}
                      rollups={grid.rollups}
                      matching={matching}
                      coverage={coverage}
                      zoom={{ town, ld }}
                      {...(outlinedEds ? { outlinedEds } : {})}
                      selectedCommitteeId={selectedCommitteeId}
                      onSelectCommittee={selectCommittee}
                      onZoom={zoomTo}
                      markCoverage={markCoverage}
                      onMarkCoverageChange={setMarkCoverage}
                      streetsFor={showStreets ? mapFile : null}
                    />
                  ) : (
                    mapSummary
                  ),
                }
              : {})}
          />
        )}
        detail={
          <>
            {linkNotFound && isDesktop && (
              <LinkedCommitteeNotFound placement={onMap ? "above" : "alone"} />
            )}
            {onMap && isDesktop && (
              // Hidden rather than removed, to keep its scroll position.
              <div
                hidden={openCommitteeId !== null}
                className="min-h-0 flex-1 overflow-y-auto"
              >
                {mapSummary}
              </div>
            )}
            {onMap && openCommitteeId !== null && (
              <OpenCommitteeBar
                area={selectedCommittee}
                coverage={coverage}
                onRetryCoverage={retryCoverage}
                onClose={closeOnMap}
              />
            )}
            {(onMap ? openCommitteeId !== null : !linkNotFound) && (
              <CommitteeDetailPane
                key={selectedCommitteeId ?? "none"}
                committeeId={selectedCommitteeId}
                committee={selectedCommittee}
                detail={detail}
                tab={url.tab}
                onTabChange={setTab}
                tabHref={tabHref}
                onBack={backToList}
                onAction={handleAction}
                focusHeadingOnMount={!isDesktop}
              />
            )}
          </>
        }
      />
      {drawerDetail && (
        <CommitteeActionDrawer
          action={actionMatchesSelection ? openAction.action : null}
          detail={drawerDetail}
          onClose={closeAction}
          onComplete={completeAction}
          returnFocusTo={openAction?.returnFocusTo}
          fallbackFocus={focusDetailHeading}
        />
      )}
    </div>
  );
}
