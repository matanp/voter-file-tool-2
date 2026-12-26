"use client";
import React, { useId } from "react";

import { SearchX } from "lucide-react";

import { Button } from "~/components/ui/button";
import { ListRowsSkeleton, LoadingRegion } from "~/components/ui/page-skeleton";
import { StatusPanel } from "~/components/ui/status-panel";
import { cn } from "~/lib/utils";
import {
  CommitteeFilters,
  type CommitteeFiltersProps,
} from "./CommitteeFilters";
import { CommitteeGrid } from "./CommitteeGrid";
import type { CommitteeTownGroup } from "./gridModel";
import {
  MemberSearchResults,
  type MemberSearchControl,
} from "./CommitteeMemberSearch";
import type { CommitteeGridStatus } from "./useCommitteeGridData";

export type CommitteeGridPaneProps = {
  /** Grid filters; the member search input is added here from `memberSearch`. */
  filters: Omit<CommitteeFiltersProps, "memberSearch">;
  groups: CommitteeTownGroup[];
  selectedCommitteeId: number | null;
  onSelectCommittee: (committeeListId: number) => void;
  status: CommitteeGridStatus;
  onRetry: () => void;
  /** Member name search (Leader and up). Hits replace the grid while it holds a query. */
  memberSearch?: MemberSearchControl;
  /** Shown at the top of the pane. */
  notice?: React.ReactNode;
  /** Shown above the filters. */
  viewSwitch?: React.ReactNode;
  /** Shown in place of the committee rows. */
  replaceRows?: React.ReactNode;
};

export function CommitteeGridPane({
  filters,
  groups,
  selectedCommitteeId,
  onSelectCommittee,
  status,
  onRetry,
  memberSearch,
  notice,
  viewSwitch,
  replaceRows,
}: CommitteeGridPaneProps) {
  const resultsId = useId();
  const showRows = replaceRows === undefined;
  const hasRows = groups.length > 0;
  const searching =
    memberSearch !== undefined && memberSearch.query.trim() !== "";
  return (
    <>
      {notice}
      {viewSwitch}
      <CommitteeFilters
        {...filters}
        {...(memberSearch
          ? {
              memberSearch: {
                value: memberSearch.query,
                onChange: memberSearch.onQueryChange,
                ...(searching ? { resultsId } : {}),
              },
            }
          : {})}
      />
      {searching ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <MemberSearchResults
            id={resultsId}
            query={memberSearch.query}
            state={memberSearch.state}
            selectedCommitteeId={selectedCommitteeId}
            onOpen={memberSearch.onOpen}
          />
        </div>
      ) : (
        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto",
            !showRows && "flex flex-col",
          )}
          aria-busy={status !== "ready" && status !== "error"}
        >
          {status === "error" && (
            <div role="alert" className="space-y-2 border-b p-3 text-sm">
              <p className="text-danger-fg">
                Couldn&apos;t load committees. Try again in a moment.
              </p>
              <Button size="sm" variant="outline" onClick={onRetry}>
                Retry
              </Button>
            </div>
          )}
          {replaceRows}
          {showRows && status === "loading" && !hasRows && (
            <LoadingRegion label="Loading committees…">
              <ListRowsSkeleton rows={8} />
            </LoadingRegion>
          )}
          {showRows && hasRows && (
            <CommitteeGrid
              groups={groups}
              selectedCommitteeId={selectedCommitteeId}
              onSelectCommittee={onSelectCommittee}
            />
          )}
          {showRows && !hasRows && (status === "ready" || status === "loading-more") && (
            <StatusPanel size="section" icon={SearchX} title="No committees match">
              Try another ED number or town, or clear a filter.
            </StatusPanel>
          )}
          {status === "loading-more" && (
            <p className="p-3 text-center text-xs text-slate-500" role="status">
              Loading more committees…
            </p>
          )}
        </div>
      )}
    </>
  );
}
