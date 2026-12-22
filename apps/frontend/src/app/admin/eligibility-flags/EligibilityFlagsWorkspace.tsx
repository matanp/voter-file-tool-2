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
  params.set("limit", String(limit));
  const { data, loading, failed, reload } = useEligibilityFlags(
    params.toString(),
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
        setChosen(selected);
        reload();
      },
      onError: (error: Error) => {
        toast({
          title: "Couldn't run the eligibility check",
          description: error.message,
          variant: "destructive",
        });
      },
    },
  );

  // The search box is ahead of `search` while the user types.
  const updating = loading || filters.search.trim() !== search;
  const flags = data?.flags ?? [];
  const selected =
    flags.find((flag) => flag.id === chosen?.id) ?? chosen ?? flags[0] ?? null;

  const detailRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isWide) setSheetOpen(false);
  }, [isWide]);

  const focusDetail = () => {
    detailRef.current?.focus({ preventScroll: true });
    detailRef.current?.scrollTo?.(0, 0);
  };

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
    if (selected?.id !== reviewed.id) return;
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
  // The answer can arrive after the review pane that asked has gone, so it needs
  // the current selection and filters, not the ones from when it was sent.
  const latestHandleReviewed = useRef(handleReviewed);
  latestHandleReviewed.current = handleReviewed;

  const review = selected && (
    <EligibilityFlagReview
      key={selected.id}
      flag={selected}
      showName={isWide}
      busy={updating}
      onReviewed={(decision) =>
        latestHandleReviewed.current(selected, decision)
      }
      onReviewFailed={() => {
        // Pinned, so the refresh can't move the pane to someone else.
        setChosen((current) => current ?? selected);
        reload();
      }}
    />
  );

  const matches = data?.total ?? 0;
  const nextPageSize = Math.min(
    FLAG_LIST_PAGE_SIZE,
    Math.max(0, matches - flags.length),
    FLAG_LIST_MAX_LIMIT - limit,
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
                    onLoadMore={() => setLimit(limit + nextPageSize)}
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
          className="flex max-h-[85dvh] flex-col gap-0 overflow-y-auto rounded-t-lg p-0"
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
  filtered,
  sharedCauseHidden,
  children,
}: {
  data: EligibilityFlagsResponse | null;
  loading: boolean;
  failed: boolean;
  filtered: boolean;
  sharedCauseHidden: boolean;
  children: React.ReactNode;
}) {
  const hasRows = data !== null && data.flags.length > 0;
  if (hasRows && (loading || !failed)) return children;
  if (loading) {
    return (
      <LoadingRegion label="Loading eligibility flags">
        <ListRowsSkeleton rows={8} />
      </LoadingRegion>
    );
  }
  // The toast has the error. Not the empty message, and not rows from the last
  // query, which may not match the filters any more.
  if (failed || !data) {
    return (
      <p className="p-4 text-sm text-slate-600">The flags didn&apos;t load.</p>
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
