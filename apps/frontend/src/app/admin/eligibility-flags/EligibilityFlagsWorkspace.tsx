"use client";

/**
 * The eligibility flag queue: a filtered list by town and ED beside the selected
 * flag's review pane from `lg` up (the Admin sidebar leaves no room for both
 * below that), or a list whose rows open the review in a bottom sheet.
 *
 * Flags raised only because their committee has no assembly district share one
 * cause. A banner states it once, and they are listed separately from the rest.
 */
import React, { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { CircleCheck } from "lucide-react";

import { ListDetailLayout } from "~/components/layout/ListDetailLayout";
import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";
import { ListRowsSkeleton, LoadingRegion } from "~/components/ui/page-skeleton";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { StatusPanel } from "~/components/ui/status-panel";
import { useToast } from "~/components/ui/use-toast";
import { useApiMutation } from "~/hooks/useApiMutation";
import { useDebouncedValue } from "~/hooks/useDebouncedValue";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { readableErrorMessage } from "~/lib/apiError";
import { cn } from "~/lib/utils";
import {
  FLAG_LIST_MAX_LIMIT,
  FLAG_LIST_PAGE_SIZE,
} from "~/lib/validations/eligibilityFlags";
import {
  EligibilityFlagFilters,
  type FlagFilters,
} from "./EligibilityFlagFilters";
import { EligibilityFlagList, focusFlagRow } from "./EligibilityFlagList";
import {
  flagAfterReview,
  flagMemberName,
  type EligibilityFlagListItem,
  type EligibilityFlagsResponse,
  type ReviewDecision,
} from "./eligibilityFlagModel";
import { EligibilityFlagReview } from "./EligibilityFlagReview";
import { useEligibilityFlags } from "./useEligibilityFlags";

type RunResponse = {
  termId: string;
  scanned: number;
  newFlags: number;
  existingPending: number;
  autoResolved: number;
  durationMs: number;
};

const SEARCH_DEBOUNCE_MS = 250;

interface EligibilityFlagsWorkspaceProps {
  activeTermId?: string;
  activeTermLabel?: string;
}

export function EligibilityFlagsWorkspace({
  activeTermId,
  activeTermLabel,
}: EligibilityFlagsWorkspaceProps) {
  const { toast } = useToast();
  const isWide = useIsDesktop("lg");
  const [filters, setFilters] = useState<FlagFilters>({
    status: "PENDING",
    reason: null,
    town: null,
    legDistrict: null,
    search: "",
  });
  const [showSharedCause, setShowSharedCause] = useState(false);
  const [limit, setLimit] = useState(FLAG_LIST_PAGE_SIZE);
  // Null shows the first flag in the pane. Otherwise the flag itself is kept, so
  // a refresh that drops it can't swap another member in under the user's hand.
  const [chosen, setChosen] = useState<EligibilityFlagListItem | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const search = useDebouncedValue(filters.search.trim(), SEARCH_DEBOUNCE_MS);
  const params = new URLSearchParams();
  if (activeTermId) params.set("termId", activeTermId);
  if (filters.status) params.set("status", filters.status);
  if (filters.reason) params.set("reason", filters.reason);
  if (filters.town) params.set("town", filters.town);
  if (filters.legDistrict !== null)
    params.set("legDistrict", String(filters.legDistrict));
  if (search) params.set("q", search);
  params.set("missingCommitteeDistrict", showSharedCause ? "only" : "exclude");
  const { data, loading, failed, dataIsCurrent, reload } = useEligibilityFlags(
    params.toString(),
    limit,
  );

  const startOver = () => {
    setLimit(FLAG_LIST_PAGE_SIZE);
    setChosen(null);
    setSheetOpen(false);
  };

  const runMutation = useApiMutation<RunResponse, { termId?: string }>(
    "/api/admin/eligibility-flags/run",
    "POST",
    {
      onSuccess: (result) => {
        toast({
          title: "Eligibility check complete",
          description: `Scanned ${result.scanned} memberships, created ${result.newFlags} new flags, auto-resolved ${result.autoResolved}.`,
          variant: "success",
        });
        // Pinned: a flag that now sorts first mustn't take the place of the one
        // under review, whose notes may be half typed.
        if (rowsMatchFilters) setChosen(selected);
        reload();
      },
      onError: (error: Error) => {
        toast({
          title: "Couldn't run the eligibility check",
          description: readableErrorMessage(error),
          variant: "destructive",
        });
      },
    },
  );

  // The search box is ahead of `search` while the user types.
  const typing = filters.search.trim() !== search;
  const updating = loading || typing;
  // False while the rows still answer earlier filters. Nothing is pinned from
  // those: the flag may not belong in the list about to arrive.
  const rowsMatchFilters = dataIsCurrent && !typing;
  const flags = data?.flags ?? [];
  const refreshed = flags.find((flag) => flag.id === chosen?.id);
  const selected = refreshed ?? chosen ?? flags[0] ?? null;
  // The pinned flag was decided, resolved or moved off the page by a refresh.
  const outdated = chosen !== null && !refreshed && !updating && !failed;
  // A check moves a flag out of the shared-cause list, still pending, once its
  // committee has a district and the member's is different.
  const outdatedNote = showSharedCause
    ? "If its committee has an assembly district now, look under “Back to other flags”. Otherwise it may have been decided or resolved."
    : "It may have been decided or resolved already. Search for this member under “All”, and under “List these flags” if that is shown.";

  const detailRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isWide) setSheetOpen(false);
  }, [isWide]);

  const focusDetail = () => {
    detailRef.current?.focus({ preventScroll: true });
    detailRef.current?.scrollTo?.(0, 0);
  };

  useEffect(() => {
    // The decision button that had focus has gone. (The sheet traps its own.)
    if (outdated && document.activeElement === document.body) {
      detailRef.current?.focus({ preventScroll: true });
    }
  }, [outdated]);

  const handleSelect = (flag: EligibilityFlagListItem) => {
    // Rendered before the focus moves, so the pane is announced with this name.
    flushSync(() => {
      setChosen(flag);
      setSheetOpen(!isWide);
    });
    focusDetail();
  };

  const handleReviewed = (
    reviewed: EligibilityFlagListItem,
    decision: ReviewDecision,
  ) => {
    reload();
    // The user moved to another flag while this one was being saved.
    if (selected?.id !== reviewed.id || !rowsMatchFilters) return;
    let next: EligibilityFlagListItem | null = reviewed;
    // Only the Pending list loses the flag; the All list keeps showing it.
    if (filters.status === "PENDING") {
      next = flagAfterReview(flags, reviewed, decision);
      flushSync(() => setChosen(next));
    }
    // Closing the sheet moves focus to the chosen row.
    if (sheetOpen) setSheetOpen(false);
    else if (next) focusDetail();
    else listRef.current?.focus();
  };
  const handleReviewFailed = (reviewed: EligibilityFlagListItem) => {
    // Pinned, so the refresh can't move the pane to someone else.
    if (selected?.id === reviewed.id && rowsMatchFilters) setChosen(selected);
    reload();
  };
  // The answer can arrive after the review pane that asked has gone, so it needs
  // the current selection and filters, not the ones from when it was sent.
  const latest = useRef({ handleReviewed, handleReviewFailed });
  latest.current = { handleReviewed, handleReviewFailed };

  const review = selected && (
    <EligibilityFlagReview
      key={selected.id}
      flag={selected}
      showName={isWide}
      // Also after a filter failed to load, when the pane is all that is left of
      // the earlier rows.
      busy={updating || !rowsMatchFilters}
      outdatedNote={outdated ? outdatedNote : undefined}
      onReviewed={(decision) =>
        latest.current.handleReviewed(selected, decision)
      }
      onReviewFailed={() => latest.current.handleReviewFailed(selected)}
    />
  );

  const matches = data?.total ?? 0;
  const nextPageSize = Math.min(
    FLAG_LIST_PAGE_SIZE,
    Math.max(0, matches - flags.length),
    Math.max(0, FLAG_LIST_MAX_LIMIT - flags.length),
  );

  return (
    <div className="flex h-[calc(100dvh-var(--app-bar-height))] w-full flex-col overflow-hidden max-sm:h-[calc(100dvh-var(--app-bar-height)-var(--toast-inset,0px))]">
      <PageHeader
        variant="compact"
        title="Eligibility Flags"
        liveStats
        stats={[
          activeTermLabel,
          data
            ? `${data.statusCounts.PENDING.toLocaleString()} pending`
            : loading && "Loading…",
        ]}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              // onError reports the failure; mutate rejects as well.
              runMutation
                .mutate(activeTermId ? { termId: activeTermId } : undefined)
                .catch(() => undefined);
            }}
            disabled={runMutation.loading}
          >
            {runMutation.loading ? "Running..." : "Run eligibility check"}
          </Button>
        }
      />
      <ListDetailLayout
        idPrefix="eligibility-flag-list"
        listLabel="Eligibility flags"
        detailLabel="Flag review"
        collapseLabel="Hide flag list"
        expandLabel="Show flag list"
        splitAt="lg"
        // Below `lg` the review opens in the sheet instead.
        showDetail={false}
        list={({ collapseButtonProps }) => (
          <>
            <EligibilityFlagFilters
              value={filters}
              onChange={(patch) => {
                setFilters((current) => ({ ...current, ...patch }));
                startOver();
              }}
              data={data}
              collapseButton={isWide ? collapseButtonProps : undefined}
            />
            {data && (
              <SharedCauseBanner
                count={data.missingCommitteeDistrictCount}
                showing={showSharedCause}
                onToggle={() => {
                  setShowSharedCause(!showSharedCause);
                  startOver();
                }}
              />
            )}
            <div
              ref={listRef}
              tabIndex={-1}
              role="group"
              aria-label="Flags"
              aria-busy={updating}
              className={cn(
                "min-h-0 flex-1 overflow-y-auto transition-opacity focus-visible:outline-none",
                data && updating && "opacity-60",
              )}
            >
              <FlagListBody
                data={data}
                loading={updating}
                failed={failed}
                dataIsCurrent={dataIsCurrent}
                onRetry={reload}
                filtered={hasFilters(filters)}
                sharedCauseHidden={!showSharedCause}
              >
                {data && (
                  <EligibilityFlagList
                    data={data}
                    selectedId={isWide ? (selected?.id ?? null) : null}
                    onSelect={handleSelect}
                    showStatus={filters.status === null}
                    nextPageSize={nextPageSize}
                    loadingMore={loading}
                    onLoadMore={() => {
                      const next = flags.length + nextPageSize;
                      // The same limit again after a failed load.
                      if (next === limit) reload();
                      else setLimit(next);
                    }}
                  />
                )}
              </FlagListBody>
            </div>
          </>
        )}
        detail={
          isWide &&
          selected && (
            <div
              ref={detailRef}
              role="group"
              aria-label={`Flag for ${flagMemberName(selected)}`}
              tabIndex={-1}
              onKeyDown={(event) => {
                if (event.key === "Escape") focusFlagRow(selected.id);
              }}
              className="min-h-0 max-w-2xl flex-1 overflow-y-auto focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
            >
              {review}
            </div>
          )
        }
      />
      <Sheet
        open={sheetOpen && !isWide && selected !== null}
        onOpenChange={(open) => {
          if (!open) setSheetOpen(false);
        }}
      >
        <SheetContent
          side="bottom"
          // The inset lets the end of the review scroll clear of an open toast.
          className="flex max-h-[85dvh] flex-col gap-0 overflow-y-auto rounded-t-lg p-0 max-sm:pb-[var(--toast-inset,0px)]"
          // The default is the notes box, which opens a phone's keyboard over
          // the reason and the decisions.
          tabIndex={-1}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!focusFlagRow(selected?.id)) listRef.current?.focus();
          }}
        >
          {selected && (
            <>
              <SheetHeader className="border-b px-4 py-3 pr-12 text-left">
                <SheetTitle className="break-words text-base">
                  {flagMemberName(selected)}
                </SheetTitle>
                <SheetDescription className="sr-only">
                  Eligibility flag review
                </SheetDescription>
              </SheetHeader>
              {review}
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

const hasFilters = (filters: FlagFilters) =>
  filters.reason !== null ||
  filters.town !== null ||
  filters.legDistrict !== null ||
  filters.search.trim() !== "";

/** The one cause behind many flags, said once, with a way to list or leave them. */
function SharedCauseBanner({
  count,
  showing,
  onToggle,
}: {
  count: number;
  showing: boolean;
  onToggle: () => void;
}) {
  if (count === 0 && !showing) return null;
  return (
    <div className="space-y-1 border-b bg-warning-bg px-3 py-2 text-xs text-warning-fg">
      <p>
        <strong className="font-semibold">
          {count.toLocaleString()} {count === 1 ? "flag" : "flags"}: committee
          has no assembly district.
        </strong>{" "}
        There is no{" "}
        <Link
          href="/admin/lted-crosswalk"
          className="rounded-sm underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          LTED crosswalk
        </Link>{" "}
        row to compare with. Add the rows, then run the eligibility check.
      </p>
      <button
        type="button"
        onClick={onToggle}
        className="rounded-sm font-medium underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
      >
        {showing ? "Back to other flags" : "List these flags"}
      </button>
    </div>
  );
}

/** The rows, or what to say instead of them. */
function FlagListBody({
  data,
  loading,
  failed,
  dataIsCurrent,
  onRetry,
  filtered,
  sharedCauseHidden,
  children,
}: {
  data: EligibilityFlagsResponse | null;
  loading: boolean;
  failed: boolean;
  dataIsCurrent: boolean;
  onRetry: () => void;
  filtered: boolean;
  sharedCauseHidden: boolean;
  children: React.ReactNode;
}) {
  const hasRows = data !== null && data.flags.length > 0;
  const retry = (
    <Button variant="outline" size="sm" onClick={onRetry}>
      Try again
    </Button>
  );
  if (hasRows && (loading || !failed || dataIsCurrent)) {
    // One shape with or without the notice, so the list isn't remounted: it
    // holds the collapsed towns and where focus goes after "Load more".
    return (
      <>
        {failed && !loading && (
          <div className="flex items-center justify-between gap-2 border-b px-3 py-2 text-sm text-slate-600">
            <p>These flags may be out of date.</p>
            {retry}
          </div>
        )}
        {children}
      </>
    );
  }
  if (loading) {
    return (
      <LoadingRegion label="Loading eligibility flags">
        <ListRowsSkeleton rows={8} />
      </LoadingRegion>
    );
  }
  // The toast has the error. Not the empty message, and not rows for earlier
  // filters.
  if (failed || !data) {
    return (
      <div className="space-y-2 p-4 text-sm text-slate-600">
        <p>The flags didn&apos;t load.</p>
        {retry}
      </div>
    );
  }
  const others = sharedCauseHidden && data.missingCommitteeDistrictCount > 0;
  return (
    <StatusPanel
      size="section"
      icon={CircleCheck}
      title={others ? "No other flags" : "No eligibility flags found"}
    >
      {filtered ? "Try fewer filters." : null}
    </StatusPanel>
  );
}
