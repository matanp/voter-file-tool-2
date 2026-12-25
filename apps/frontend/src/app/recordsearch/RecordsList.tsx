"use client";
import React, { useContext } from "react";
import { flushSync } from "react-dom";
import { useSearchParams } from "next/navigation";
import { useProgressNavigate } from "~/components/ui/route-progress";
import { useSession } from "next-auth/react";
import { PrivilegeLevel, type DropdownLists } from "@prisma/client";
import { AlertTriangle, SearchX } from "lucide-react";
import {
  MAX_RECORDS_FOR_EXPORT,
  ADMIN_CONTACT_INFO,
  type SearchQueryField,
} from "@voter-file-tool/shared-validators";

import { ListDetailLayout } from "~/components/layout/ListDetailLayout";
import { PageHeader } from "~/components/layout/PageHeader";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { Button } from "~/components/ui/button";
import { ListRowsSkeleton } from "~/components/ui/page-skeleton";
import { StatusPanel } from "~/components/ui/status-panel";
import { useToast } from "~/components/ui/use-toast";
import { useVoterSearch } from "~/contexts/VoterSearchContext";
import { useApiMutation } from "~/hooks/useApiMutation";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { track } from "~/lib/analytics";
import { withVoterPlaced, type RecordSearchResult } from "~/lib/recordSearch";
import { quickNameFromUrl } from "~/lib/recordSearchUrl";
import {
  fetchLoadedPages,
  SearchAccessLostError,
  withFreshCommittees,
} from "~/lib/refreshCommittees";
import {
  clearSavedRecordSearch,
  savedSearchForHistoryEntry,
  saveRecordSearch,
  tagHistoryEntry,
  updateSavedRecordSearch,
  type SavedRecordSearch,
} from "~/lib/savedRecordSearch";
import { searchCriteria } from "~/lib/searchCriteria";
import { SearchFieldProcessor } from "~/lib/searchFieldProcessor";
import { useSearchModePreference } from "~/lib/useSearchModePreference";
import { cn, hasPrivilegeFor } from "~/lib/utils";
import { personName } from "~/lib/personName";
import type { SearchField } from "~/types/searchFields";
import { useVoterCommitteeAction } from "./useVoterCommitteeAction";
import { VoterDetail, VoterDetailSheet } from "./VoterDetail";
import VoterRecordSearch from "./VoterRecordSearch";
import { focusVoterRow, VoterResultList } from "./VoterResultList";

const PAGE_SIZE = 100;
const SEARCH_FORM_ID = "voter-search-form";
const EXPORT_LIMIT_ID = "voter-export-limit";

type SearchRequest = {
  searchQuery: SearchQueryField[];
  pageSize: number;
  page: number;
  includeCommittee: boolean;
};
type SearchResponse = { data: RecordSearchResult[]; totalRecords: number };

interface RecordsListProps {
  dropdownList: DropdownLists;
}

/** Same criteria in any order: removing and re-adding a filter isn't a change. */
const sameCriteria = (a: string[], b: string[]) =>
  a.length === b.length &&
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/**
 * The Voters page. On Back or Forward to the history entry the last search was run on, it opens
 * with that search; any other visit starts blank.
 */
export const RecordsList: React.FC<RecordsListProps> = ({ dropdownList }) => {
  const { setSearchQuery: setContextSearchQuery, clearSearchQuery } =
    useVoterSearch();
  const [{ visit, restored }, setView] = React.useState<{
    visit: number;
    restored: SavedRecordSearch | null;
  }>({ visit: 0, restored: null });
  const openWith = React.useCallback(
    (search: SavedRecordSearch | null) => {
      // Export and the rows' searched fields read the context.
      if (search) setContextSearchQuery(search.rows, search.query);
      setView((prev) => ({ visit: prev.visit + 1, restored: search }));
    },
    [setContextSearchQuery],
  );
  // Before paint, so the blank form never shows. Not during render: see
  // `savedSearchForHistoryEntry`.
  React.useLayoutEffect(() => {
    const search = savedSearchForHistoryEntry();
    if (search) openWith(search);
  }, [openWith]);
  // A jump between two Voters entries (long-press Back) keeps this component mounted.
  React.useEffect(() => {
    const { pathname } = window.location;
    const onPopState = () => {
      if (window.location.pathname === pathname) {
        openWith(savedSearchForHistoryEntry());
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [openWith]);

  const handleAccessLost = React.useCallback(() => {
    clearSavedRecordSearch();
    clearSearchQuery();
    openWith(null);
  }, [clearSearchQuery, openWith]);

  return (
    <RecordSearchPage
      // A new instance, so everything restored is simply its initial state.
      key={visit}
      dropdownList={dropdownList}
      restored={restored}
      onAccessLost={handleAccessLost}
    />
  );
};

interface RecordSearchPageProps extends RecordsListProps {
  /** The search to open with. Read once, on mount. */
  restored: SavedRecordSearch | null;
  /** Restoring found that the session has ended or may no longer search. */
  onAccessLost: () => void;
}

/**
 * The page itself: the search form, then the results as a list with a detail
 * pane from `md` up, or a list whose rows open a sheet on phones. Once there are
 * results, the form folds away behind "Edit search" on phones. While the form
 * holds criteria that haven't been searched, the results are dimmed.
 */
const RecordSearchPage: React.FC<RecordSearchPageProps> = ({
  dropdownList,
  restored,
  onAccessLost,
}) => {
  const navigate = useProgressNavigate();
  const { toast } = useToast();
  const { status, data: session } = useSession();
  const { actingPrivilege } = useContext(GlobalContext);
  const { setSearchQuery: setContextSearchQuery, fieldsList: searchedFields } =
    useVoterSearch();
  const isDesktop = useIsDesktop();
  const [records, setRecords] = React.useState<RecordSearchResult[]>(
    restored?.results?.records ?? [],
  );
  const [totalRecords, setTotalRecords] = React.useState(
    restored?.results?.totalRecords ?? 0,
  );
  const [criteria, setCriteria] = React.useState<string[]>(() =>
    restored ? searchCriteria(restored.rows) : [],
  );
  // What the form would search for now; null until it reports.
  const [draftCriteria, setDraftCriteria] = React.useState<string[] | null>(
    null,
  );
  // What the form says about blank filters after a search.
  const [blankNote, setBlankNote] = React.useState("");
  const [page, setPage] = React.useState(restored?.results?.page ?? 1);
  const [hasSearched, setHasSearched] = React.useState(
    Boolean(restored?.results),
  );
  const [searchFailed, setSearchFailed] = React.useState(false);
  const [editingSearch, setEditingSearch] = React.useState(false);
  const [selectedId, setSelectedId] = React.useState<string | null>(
    restored?.selectedId ?? null,
  );
  const [sheetOpen, setSheetOpen] = React.useState(false);
  // The last submitted search. A response to any other one is out of date.
  const latestQuery = React.useRef<SearchQueryField[]>(restored?.query ?? []);
  // The same search's id in `savedRecordSearch`.
  const savedId = React.useRef<string | null>(restored?.id ?? null);
  // Set while a restored search's committee details are being fetched again.
  const committeeRefresh = React.useRef<AbortController | null>(null);
  // A name in the URL (the home page's "Find a voter") opens simple mode and runs once.
  const searchParams = useSearchParams();
  const [urlQuickName] = React.useState(() =>
    restored ? null : quickNameFromUrl(searchParams),
  );
  const {
    mode: searchMode,
    setMode: setSearchMode,
    ready: searchModeReady,
  } = useSearchModePreference(
    restored?.mode ?? (urlQuickName ? "simple" : undefined),
    { readyWithOverride: restored !== null },
  );

  // Searches can overlap, and each mutation has one `loading` flag for all its
  // requests, so what is in flight for the latest search is tracked here.
  // A search restored before it had results is run again, below.
  const [searching, setSearching] = React.useState(
    restored !== null && !restored.results,
  );
  const [loadingMore, setLoadingMore] = React.useState(false);
  const { mutate: fetchVoters } = useApiMutation<SearchResponse, SearchRequest>(
    "/api/fetchFilteredData",
    "POST",
  );

  const canExport = hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Admin);
  // The server sends committee membership by the real role; this only hides it
  // when a Developer is acting as a role that couldn't see rosters. It can't
  // narrow it: a Developer acting as Leader sees badges for every committee
  // (their real scope), not just one Leader's assignments.
  const showCommitteeMembership = hasPrivilegeFor(
    actingPrivilege,
    PrivilegeLevel.Leader,
  );
  // Ask for membership only when the real role could get it; the server
  // decides scope either way and returns nothing below Leader.
  const includeCommittee = hasPrivilegeFor(
    session?.user?.privilegeLevel ?? PrivilegeLevel.ReadAccess,
    PrivilegeLevel.Leader,
  );

  const runSearch = React.useCallback(
    (searchQueryParam: SearchField[], { tracked }: { tracked: boolean }) => {
      const searchQuery =
        SearchFieldProcessor.convertSearchFieldsToSearchQuery(searchQueryParam);

      committeeRefresh.current?.abort();
      latestQuery.current = searchQuery;
      savedId.current = saveRecordSearch({
        rows: searchQueryParam,
        query: searchQuery,
        mode: searchMode,
      });
      setPage(1);
      setCriteria(searchCriteria(searchQueryParam));
      setEditingSearch(false);
      setSelectedId(null);
      setSheetOpen(false);

      setSearching(true);
      setLoadingMore(false);

      const startedAt = Date.now();
      const trackSearch = (
        outcome: "success" | "error",
        resultCount: number | null,
      ) => {
        if (!tracked) return;
        track("record_search_performed", {
          // The mode the search was sent in, even if the user switched since.
          mode: searchMode,
          // Field names only.
          criteria_fields: [...new Set(searchQuery.map((q) => q.field))].sort(),
          result_count: resultCount,
          duration_ms: Date.now() - startedAt,
          outcome,
        });
      };

      void fetchVoters({
        searchQuery,
        pageSize: PAGE_SIZE,
        page: 1,
        includeCommittee,
      }).then(
        (data) => {
          if (latestQuery.current !== searchQuery) return;
          setSearching(false);
          setRecords(data.data);
          setTotalRecords(data.totalRecords);
          setHasSearched(true);
          setSearchFailed(false);
          trackSearch("success", data.totalRecords);
        },
        (error) => {
          if (latestQuery.current !== searchQuery) return;
          console.error("Search failed:", error);
          setSearching(false);
          setRecords([]);
          setTotalRecords(0);
          // Shown in place of the results (not as a toast) so it can't be missed or
          // replaced, and so it's never mistaken for "No voters found".
          setSearchFailed(true);
          trackSearch("error", null);
        },
      );

      setContextSearchQuery(searchQueryParam, searchQuery);
    },
    [fetchVoters, setContextSearchQuery, includeCommittee, searchMode],
  );
  const handleSubmit = React.useCallback(
    async (rows: SearchField[]) => runSearch(rows, { tracked: true }),
    [runSearch],
  );

  // Once, on mount: finish restoring. Results show at once, and only their committee details are
  // brought up to date. A search left before its response arrived (or that failed) runs again;
  // its first run was already tracked.
  const rerunStarted = React.useRef(false);
  const finishRestoring = React.useRef(() => {
    if (!restored) return;
    if (!restored.results) {
      if (rerunStarted.current) return;
      rerunStarted.current = true;
      runSearch(restored.rows, { tracked: false });
      return;
    }
    const refresh = new AbortController();
    committeeRefresh.current = refresh;
    fetchLoadedPages({
      searchQuery: restored.query,
      pageSize: PAGE_SIZE,
      // Without committee details there is nothing to update, and one page shows whether the
      // session still has access.
      pages: includeCommittee ? restored.results.page : 1,
      includeCommittee,
      signal: refresh.signal,
    }).then(
      (fresh) => {
        if (refresh.signal.aborted) return;
        setRecords((prev) => withFreshCommittees(prev, fresh));
      },
      (error) => {
        if (refresh.signal.aborted) return;
        if (error instanceof SearchAccessLostError) onAccessLost();
        else console.error("Committee refresh failed:", error);
      },
    );
  });
  React.useEffect(() => {
    finishRestoring.current();
    return () => committeeRefresh.current?.abort();
  }, []);

  // The header's Voters link refreshes this page in place, which sends a new `dropdownList`. The
  // search stays on screen, so Back should still find it.
  React.useEffect(() => tagHistoryEntry(savedId.current), [dropdownList]);

  // Keep the saved search in step with what is on screen.
  React.useEffect(() => {
    updateSavedRecordSearch(savedId.current, {
      results:
        hasSearched && !searching && !searchFailed
          ? { records, totalRecords, page }
          : null,
      selectedId,
    });
  }, [
    hasSearched,
    page,
    records,
    searchFailed,
    searching,
    selectedId,
    totalRecords,
  ]);

  const listRef = React.useRef<HTMLDivElement>(null);
  const [restoredScrollTop] = React.useState(restored?.scrollTop ?? 0);
  React.useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = restoredScrollTop;
  }, [restoredScrollTop]);

  const handleLoadMore = () => {
    committeeRefresh.current?.abort();
    const searchQuery = latestQuery.current;
    setLoadingMore(true);
    void fetchVoters({
      searchQuery,
      pageSize: PAGE_SIZE,
      page: page + 1,
      includeCommittee,
    }).then(
      (data) => {
        if (latestQuery.current !== searchQuery) return;
        setLoadingMore(false);
        setRecords((prev) => [...prev, ...data.data]);
        setPage((prev) => prev + 1);
      },
      (error) => {
        if (latestQuery.current !== searchQuery) return;
        console.error("Load more failed:", error);
        setLoadingMore(false);
        toast({
          title: "Couldn't load more results",
          description: "Try again.",
          variant: "destructive",
        });
      },
    );
  };

  const hasResults = records.length > 0;
  const canFoldForm = hasResults && !isDesktop;
  const formVisible = !canFoldForm || editingSearch;
  // With results the page is the screen's height and the list scrolls inside it.
  const pageScrolls = !hasResults;
  const resultsStale =
    hasResults &&
    !searching &&
    draftCriteria !== null &&
    !sameCriteria(draftCriteria, criteria);

  const formRef = React.useRef<HTMLDivElement>(null);
  const editButtonRef = React.useRef<HTMLButtonElement>(null);
  const focusFormOnOpen = React.useRef(false);
  const foldMovedFocus = React.useRef(false);
  React.useLayoutEffect(() => {
    const form = formRef.current;
    if (formVisible) {
      if (focusFormOnOpen.current) {
        // The name box, or the builder's first chip or "Add filter".
        form?.querySelector<HTMLElement>("input, fieldset button")?.focus();
      } else if (
        foldMovedFocus.current &&
        !hasResults &&
        document.activeElement === document.body
      ) {
        // The search found nothing, so "Edit search" went away with its focus.
        form?.querySelector<HTMLElement>('button[type="submit"]')?.focus();
      }
      focusFormOnOpen.current = false;
      foldMovedFocus.current = false;
    } else if (form?.contains(document.activeElement)) {
      // Folding the form would drop its focus to <body>.
      editButtonRef.current?.focus();
      foldMovedFocus.current = true;
    }
  }, [formVisible, hasResults]);

  // Widening past the phone layout closes the sheet for good.
  React.useEffect(() => {
    if (isDesktop) setSheetOpen(false);
  }, [isDesktop]);

  const detailRef = React.useRef<HTMLDivElement>(null);
  const handleSelect = (record: RecordSearchResult) => {
    // Rendered before the focus moves, so the pane is announced with this voter's name.
    flushSync(() => {
      setSelectedId(record.VRCNUM);
      setSheetOpen(!isDesktop);
    });
    // Otherwise the details are a Tab through every remaining row away.
    // Scrolling the pane into view would move the clicked row.
    detailRef.current?.focus({ preventScroll: true });
    detailRef.current?.scrollTo?.(0, 0);
  };

  const selected =
    records.find((record) => record.VRCNUM === selectedId) ?? records[0];
  const { committeeAction, drawer: committeeDrawer } = useVoterCommitteeAction({
    // Nobody is on screen while a search runs, even if it brings back the same voter.
    selectedId:
      !searching && (isDesktop || sheetOpen) ? selected?.VRCNUM : undefined,
    onPlaced: (voterId, outcome) => {
      // A refresh still under way may have been read before this change, and would undo it.
      committeeRefresh.current?.abort();
      setRecords((prev) => withVoterPlaced(prev, voterId, outcome));
    },
  });
  const showExport = canExport && totalRecords > 0 && !searching;
  const tooManyToExport = totalRecords > MAX_RECORDS_FOR_EXPORT;

  let stats: React.ReactNode[];
  if (searching) stats = ["Searching…"];
  else if (searchFailed) stats = [];
  else if (hasSearched) {
    stats = [
      `${totalRecords.toLocaleString()} ${totalRecords === 1 ? "voter" : "voters"}`,
      records.length < totalRecords &&
        `showing ${records.length.toLocaleString()}`,
      resultsStale && "Search to update",
    ];
  } else {
    stats = ["Search by name, or use Advanced for address, district or party"];
  }

  return (
    <div
      className={cn(
        "flex w-full flex-col",
        !pageScrolls &&
          "h-[calc(100dvh-var(--app-bar-height))] overflow-hidden max-sm:h-[calc(100dvh-var(--app-bar-height)-var(--toast-inset,0px))]",
      )}
    >
      <PageHeader
        variant="compact"
        title="Voters"
        stats={stats}
        liveStats
        actions={
          showExport && (
            <Button
              variant="outline"
              size="sm"
              // The voter list report page reads the search from context.
              onClick={() => navigate("/voter-list-reports")}
              disabled={tooManyToExport}
              aria-describedby={tooManyToExport ? EXPORT_LIMIT_ID : undefined}
            >
              Export
            </Button>
          )
        }
      />
      {showExport && tooManyToExport && (
        <p
          id={EXPORT_LIMIT_ID}
          className="border-b px-4 py-1.5 text-xs text-slate-500"
        >
          {ADMIN_CONTACT_INFO}
        </p>
      )}
      {criteria.length > 0 && (
        <div className="flex items-center gap-2 border-b px-4 py-1.5 text-xs">
          {/* One line on phones: chips shrink rather than wrap. */}
          <ul
            aria-label="Searched for"
            className="flex min-w-0 flex-1 gap-1 md:flex-wrap"
          >
            {criteria.map((text) => (
              <li
                key={text}
                title={text}
                className="min-w-0 truncate rounded-full border px-2 py-0.5 text-slate-600"
              >
                {text}
              </li>
            ))}
          </ul>
          {canFoldForm && (
            <button
              ref={editButtonRef}
              type="button"
              aria-expanded={editingSearch}
              aria-controls={SEARCH_FORM_ID}
              onClick={() => {
                focusFormOnOpen.current = !editingSearch;
                setEditingSearch(!editingSearch);
              }}
              className="shrink-0 rounded-sm px-1 py-1 font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              {editingSearch ? "Hide search" : "Edit search"}
            </button>
          )}
        </div>
      )}

      {/* Hidden, not unmounted, so what was typed is still there on Edit. */}
      <div
        ref={formRef}
        id={SEARCH_FORM_ID}
        className={cn("px-4 py-3", !formVisible && "hidden")}
      >
        {searchModeReady && (
          <VoterRecordSearch
            handleSubmit={handleSubmit}
            dropdownList={dropdownList}
            isAuthenticated={status === "authenticated"}
            mode={searchMode}
            onModeChange={(next) => {
              // Keep the form open: the builder would otherwise fold at once.
              setEditingSearch(true);
              setSearchMode(next);
            }}
            initialQuickName={urlQuickName}
            restoredRows={restored?.rows}
            onCriteriaChange={setDraftCriteria}
            onBlankNoteChange={setBlankNote}
          />
        )}
      </div>
      {/* Outside the form, which folds away on phones. Always rendered, so screen readers announce
          a note that appears. */}
      <p
        role="status"
        className={cn(
          "text-sm text-slate-600",
          (formVisible || blankNote) && "border-b",
          blankNote && "px-4 pb-2",
          blankNote && !formVisible && "pt-2",
        )}
      >
        {blankNote}
      </p>

      {searching ? (
        // The header's live stat line says "Searching…".
        <div aria-hidden className="min-h-0 flex-1 overflow-hidden">
          <ListRowsSkeleton rows={10} className="md:max-w-[460px]" />
        </div>
      ) : hasResults ? (
        <div
          data-stale={resultsStale || undefined}
          className={cn(
            "flex min-h-0 flex-1 flex-col transition-opacity",
            // Still usable: dimmed only to show they're from the last search.
            resultsStale && "opacity-50",
          )}
        >
          <ListDetailLayout
            idPrefix="voter-results"
            listLabel="Search results"
            detailLabel="Voter details"
            // Phones show the details in the sheet below instead.
            showDetail={false}
            list={
              <div
                ref={listRef}
                onScroll={(event) =>
                  updateSavedRecordSearch(savedId.current, {
                    scrollTop: event.currentTarget.scrollTop,
                  })
                }
                className="min-h-0 flex-1 overflow-y-auto"
              >
                <VoterResultList
                  records={records}
                  searchedFields={searchedFields}
                  showCommitteeMembership={showCommitteeMembership}
                  selectedId={isDesktop ? selected?.VRCNUM : null}
                  onSelect={handleSelect}
                  paging={{
                    total: totalRecords,
                    loadMore: handleLoadMore,
                    loading: loadingMore,
                  }}
                />
              </div>
            }
            detail={
              isDesktop &&
              selected && (
                <div
                  ref={detailRef}
                  role="group"
                  aria-label={`Details for ${personName(selected)}`}
                  tabIndex={-1}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") focusVoterRow(selected.VRCNUM);
                  }}
                  className="min-h-0 flex-1 overflow-y-auto focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
                >
                  <VoterDetail
                    key={selected.VRCNUM}
                    record={selected}
                    showCommittees={showCommitteeMembership}
                    committeeAction={committeeAction}
                  />
                </div>
              )
            }
          />
          <VoterDetailSheet
            record={selected}
            open={sheetOpen && !isDesktop}
            onClose={() => setSheetOpen(false)}
            showCommittees={showCommitteeMembership}
            committeeAction={committeeAction}
          />
          {committeeDrawer}
        </div>
      ) : searchFailed ? (
        <StatusPanel
          size="section"
          icon={AlertTriangle}
          tone="danger"
          role="alert"
          title="Search failed"
        >
          The search couldn&apos;t be completed. Try again.
        </StatusPanel>
      ) : hasSearched ? (
        <StatusPanel size="section" icon={SearchX} title="No voters found">
          Check the spelling, or search with fewer details.
        </StatusPanel>
      ) : (
        status !== "authenticated" && (
          <p className="p-4 text-sm text-slate-600">
            Please log in to search voter records.
          </p>
        )
      )}
    </div>
  );
};
