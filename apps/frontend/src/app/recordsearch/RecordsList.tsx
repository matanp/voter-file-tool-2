"use client";
import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import VoterRecordSearch from "./VoterRecordSearch";
import { type DropdownLists } from "@prisma/client";
import type { RecordSearchResult } from "~/lib/recordSearch";
import { VoterRecordTable } from "./VoterRecordTable";
import { VoterRecordCardList } from "./VoterRecordCardList";
import { VoterRecordTableSkeleton } from "./VoterRecordTableSkeleton";
import { Button } from "~/components/ui/button";
import { useToast } from "~/components/ui/use-toast";
import { useVoterSearch } from "~/contexts/VoterSearchContext";
import {
  MAX_RECORDS_FOR_EXPORT,
  ADMIN_CONTACT_INFO,
  type SearchQueryField,
} from "@voter-file-tool/shared-validators";
import type { SearchField } from "~/types/searchFields";
import { SearchFieldProcessor } from "~/lib/searchFieldProcessor";
import { createSmartFieldsList } from "~/lib/searchFieldUtils";
import { scrollToElement } from "~/lib/scrollUtils";
import { AlertTriangle, Info, SearchX } from "lucide-react";
import { StatusPanel } from "~/components/ui/status-panel";
import { useApiMutation } from "~/hooks/useApiMutation";
import { useContext } from "react";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { PrivilegeLevel } from "@prisma/client";
import { hasPrivilegeFor } from "~/lib/utils";
import { useSearchModePreference } from "~/lib/useSearchModePreference";
import { quickNameFromUrl } from "~/lib/recordSearchUrl";
import { track } from "~/lib/analytics";

const LOADING_SECTION_ID = "loading-section";

interface RecordsListProps {
  dropdownList: DropdownLists;
}

// Type-safe conversion using discriminated union properly

export const RecordsList: React.FC<RecordsListProps> = ({ dropdownList }) => {
  const router = useRouter();
  const { toast } = useToast();
  const { status, data: session } = useSession();
  const { actingPrivilege } = useContext(GlobalContext);
  const {
    setSearchQuery: setContextSearchQuery,
    fieldsList: contextFieldsList,
  } = useVoterSearch();
  const [records, setRecords] = React.useState<RecordSearchResult[]>([]);
  const [totalRecords, setTotalRecords] = React.useState(0);
  const [searchQuery, setSearchQuery] = React.useState<SearchQueryField[]>([]);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(100);
  const [hasSearched, setHasSearched] = React.useState(false);
  const [searchFailed, setSearchFailed] = React.useState(false);
  const [isHoveringInfo, setIsHoveringInfo] = React.useState(false);
  // A name in the URL (the home page's "Find a voter") opens simple mode and runs once.
  const searchParams = useSearchParams();
  const [urlQuickName] = React.useState(() => quickNameFromUrl(searchParams));
  const {
    mode: searchMode,
    setMode: setSearchMode,
    ready: searchModeReady,
  } = useSearchModePreference(urlQuickName ? "simple" : undefined);

  // API mutation hooks
  const searchMutation = useApiMutation<
    {
      data: RecordSearchResult[];
      totalRecords: number;
    },
    {
      searchQuery: SearchQueryField[];
      pageSize: number;
      page: number;
      includeCommittee: boolean;
    }
  >("/api/fetchFilteredData", "POST", {
    onSuccess: (data) => {
      setRecords(data.data);
      setTotalRecords(data.totalRecords);
      setHasSearched(true);
      setSearchFailed(false);
      trackSearch("success", data.totalRecords);
    },
    onError: (error) => {
      console.error("Search failed:", error);
      setRecords([]);
      setTotalRecords(0);
      // Shown in place of the results (not as a toast) so it can't be missed or
      // replaced, and so it's never mistaken for "No voters found".
      setSearchFailed(true);
      trackSearch("error", null);
    },
  });

  // The search in flight, for record_search_performed. Field names only.
  const pendingSearch = React.useRef<{
    mode: typeof searchMode;
    fields: string[];
    startedAt: number;
  } | null>(null);
  const trackSearch = (
    outcome: "success" | "error",
    resultCount: number | null,
  ) => {
    const pending = pendingSearch.current;
    if (!pending) return;
    pendingSearch.current = null;
    track("record_search_performed", {
      // The mode the search was sent in, even if the user switched since.
      mode: pending.mode,
      criteria_fields: pending.fields,
      result_count: resultCount,
      duration_ms: Date.now() - pending.startedAt,
      outcome,
    });
  };

  const loadMoreMutation = useApiMutation<
    {
      data: RecordSearchResult[];
      totalRecords: number;
    },
    {
      searchQuery: SearchQueryField[];
      pageSize: number;
      page: number;
      includeCommittee: boolean;
    }
  >("/api/fetchFilteredData", "POST", {
    onSuccess: (data) => {
      setRecords((prev) => [...prev, ...data.data]);
      setPage((prev) => prev + 1);
    },
    onError: (error) => {
      console.error("Load more failed:", error);
      toast({
        title: "Couldn't load more results",
        description: "Try again.",
        variant: "destructive",
      });
    },
  });

  const fieldsList = React.useMemo(() => {
    return createSmartFieldsList(contextFieldsList);
  }, [contextFieldsList]);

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

  const handleSubmit = React.useCallback(
    async (searchQueryParam: SearchField[]) => {
      setPage(1);
      setPageSize(100);

      const flattenedQuery =
        SearchFieldProcessor.convertSearchFieldsToSearchQuery(searchQueryParam);

      setSearchQuery(flattenedQuery);

      pendingSearch.current = {
        mode: searchMode,
        fields: [...new Set(flattenedQuery.map((q) => q.field))].sort(),
        startedAt: Date.now(),
      };
      // onError shows the "Search failed" panel; mutate rethrows, so swallow it here.
      searchMutation
        .mutate({
          searchQuery: flattenedQuery,
          pageSize: 100,
          page: 1,
          includeCommittee,
        })
        .catch(() => undefined);

      setContextSearchQuery(searchQueryParam, flattenedQuery);

      setTimeout(() => {
        scrollToElement(LOADING_SECTION_ID);
      }, 100);
    },
    [searchMutation, setContextSearchQuery, includeCommittee, searchMode],
  );

  const handleLoadMore = React.useCallback(async () => {
    // onError shows the toast; mutate rethrows, so swallow it here.
    loadMoreMutation
      .mutate({
        searchQuery: searchQuery,
        pageSize,
        page: page + 1,
        includeCommittee,
      })
      .catch(() => undefined);
  }, [loadMoreMutation, searchQuery, pageSize, page, includeCommittee]);

  const handleExport = () => {
    if (totalRecords > MAX_RECORDS_FOR_EXPORT) {
      toast({
        title: "Too many records to export",
        description: `Cannot export ${totalRecords.toLocaleString()} records. Maximum allowed is ${MAX_RECORDS_FOR_EXPORT.toLocaleString()}. ${ADMIN_CONTACT_INFO}`,
        variant: "destructive",
      });
      return;
    }

    if (totalRecords === 0) {
      toast({
        title: "No records to export",
        description: "Please search for voter records first.",
        variant: "destructive",
      });
      return;
    }

    // Navigate to voter list report page (search data is already in context)
    // Use setTimeout to ensure navigation happens after any pending state updates
    setTimeout(() => {
      router.push("/voter-list-reports");
    }, 0);
  };

  return (
    <div>
      <div className="bg-surface-subtle pt-2">
        <div className="w-full flex justify-center">
          <h1 className="primary-header">Voters</h1>
        </div>
        <div className="border-grey-400 border-b-2">
          {searchModeReady && (
            <VoterRecordSearch
              handleSubmit={handleSubmit}
              dropdownList={dropdownList}
              isAuthenticated={status === "authenticated"}
              mode={searchMode}
              onModeChange={setSearchMode}
              initialQuickName={urlQuickName}
            />
          )}
        </div>
      </div>
      <div className="w-full flex justify-center pt-2">
        <h2 className="primary-header">Voter Records</h2>
      </div>
      {hasSearched && totalRecords > 0 && canExport && (
        <div className="w-full flex flex-col items-center px-4 pt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-center gap-4">
            <Button
              onClick={handleExport}
              disabled={totalRecords > MAX_RECORDS_FOR_EXPORT}
              className="bg-primary hover:bg-primary/90"
            >
              {totalRecords > MAX_RECORDS_FOR_EXPORT
                ? `Export (${totalRecords.toLocaleString()} records - too many)`
                : `Export ${totalRecords.toLocaleString()} Records`}
            </Button>
            {totalRecords > MAX_RECORDS_FOR_EXPORT && (
              <div className="relative">
                <Info
                  className="h-5 w-5 text-amber-600 cursor-help"
                  onMouseEnter={() => setIsHoveringInfo(true)}
                  onMouseLeave={() => setIsHoveringInfo(false)}
                  onClick={() => setIsHoveringInfo(!isHoveringInfo)}
                />
                {isHoveringInfo && (
                  <div className="absolute top-6 left-1/2 transform -translate-x-1/2 z-10 w-96 max-w-[calc(100vw-2rem)] p-4 bg-amber-50 border border-amber-200 rounded-md shadow-lg">
                    <p className="text-sm text-amber-800 font-medium text-center">
                      Large Export Request
                    </p>
                    <p className="text-sm text-amber-700 mt-1 text-center">
                      {ADMIN_CONTACT_INFO}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      <div className="mx-4 my-6 md:m-10">
        {searchMutation.loading && (
          <VoterRecordTableSkeleton
            fieldsList={fieldsList}
            scrollId={LOADING_SECTION_ID}
          />
        )}

        {records.length > 0 && !searchMutation.loading && (
          <>
            {/* Cards on phones, the table from md up. */}
            <div className="md:hidden">
              <VoterRecordCardList
                records={records}
                showCommitteeMembership={showCommitteeMembership}
                fieldsList={fieldsList}
                loadMore={handleLoadMore}
                totalRecords={totalRecords}
              />
            </div>
            <div className="hidden md:block">
              <VoterRecordTable
                records={records}
                showCommitteeMembership={showCommitteeMembership}
                fieldsList={fieldsList}
                paginated={true}
                loadMore={handleLoadMore}
                totalRecords={totalRecords}
              />
            </div>
          </>
        )}
      </div>

      {!records.length && !searchMutation.loading &&
        (searchFailed ? (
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
          <p className="mx-4 md:ml-10">
            {status === "authenticated"
              ? "Submit a search query to see results."
              : "Please log in to search voter records."}
          </p>
        ))}
    </div>
  );
};
