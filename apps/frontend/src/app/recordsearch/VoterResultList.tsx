"use client";
import React from "react";

import { Button } from "~/components/ui/button";
import { ListRow } from "~/components/ui/grouped-list";
import { StatusBadge } from "~/components/ui/status-badge";
import { currentPage, track } from "~/lib/analytics";
import type { RecordSearchResult } from "~/lib/recordSearch";
import { personName } from "~/lib/personName";
import { ageOn, presentText, voterRowLine } from "~/lib/voterSummary";
import type { FieldName } from "./fieldsConfig";

/** How many more voters a page of results brings. */
const PAGE_SIZE = 100;

type VoterResultListProps = {
  records: RecordSearchResult[];
  /** Fields the search used; the ones a row doesn't already show go at the end of its second line. */
  searchedFields?: readonly FieldName[];
  /** Mark voters with an `activeCommittee` (the acting role is Leader or up). */
  showCommitteeMembership?: boolean;
  /** The voter whose details are beside the list; its row gets the selected bar. */
  selectedId?: string | null;
  onSelect: (record: RecordSearchResult) => void;
  /** Server-paged results: the full count and how to get the next page. */
  paging?: {
    total: number;
    loadMore: () => void;
    loading: boolean;
  };
};

const rowId = (voterId: string) => `voter-row-${voterId}`;

/** Puts focus back on a voter's row, e.g. when their details sheet closes. */
export function focusVoterRow(voterId: string | undefined) {
  if (voterId) document.getElementById(rowId(voterId))?.focus();
}

/**
 * Voters as dense two-line rows: name, age, party and membership, then address,
 * town, LD and ED, so voters who share a name can be told apart in the list. The
 * whole row is the button; the caller shows the chosen voter's details beside
 * the list or in a `VoterDetailSheet`. For rows that need controls of their own,
 * use `VoterRecordTable`.
 */
export function VoterResultList({
  records,
  searchedFields = [],
  showCommitteeMembership = false,
  selectedId = null,
  onSelect,
  paging,
}: VoterResultListProps) {
  // The last page removes the "Load more" button under the user's focus, so each
  // page moves focus to its first new row, unless the user has since gone elsewhere.
  const focusFrom = React.useRef<number | null>(null);
  const loadMoreRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    const index = focusFrom.current;
    const first = index === null ? undefined : records[index];
    if (!first) return;
    focusFrom.current = null;
    const active = document.activeElement;
    if (active !== document.body && active !== loadMoreRef.current) return;
    document
      .getElementById(rowId(first.VRCNUM))
      ?.focus({ preventScroll: true });
  }, [records]);

  const remaining = paging ? paging.total - records.length : 0;

  return (
    <>
      {/* `relative` keeps the rows' sr-only text (absolutely positioned) inside the
          caller's scroll area; otherwise it makes the whole page scroll. */}
      <ul aria-label="Voter records" className="relative">
        {records.map((record) => {
          const age = ageOn(record.DOB);
          const party = presentText(record.party);
          return (
            <li key={record.VRCNUM}>
              <ListRow
                id={rowId(record.VRCNUM)}
                selected={record.VRCNUM === selectedId}
                onClick={() => {
                  track("voter_details_opened", { from: currentPage() });
                  onSelect(record);
                }}
              >
                {/* The sr-only commas keep the parts apart in the row's accessible name. */}
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-x-2">
                    <span className="min-w-0 break-words font-medium">
                      {personName(record)}
                    </span>
                    {age !== null && (
                      <span className="text-xs tabular-nums text-slate-600">
                        <span className="sr-only">, age </span>
                        {age}
                      </span>
                    )}
                    {party && (
                      <span className="rounded border px-1 text-[11px] leading-4 text-slate-600">
                        <span className="sr-only">, </span>
                        {party}
                      </span>
                    )}
                    {showCommitteeMembership && record.activeCommittee && (
                      <StatusBadge tone="success" className="px-1.5 py-0">
                        <span className="sr-only">, committee </span>
                        Member
                      </StatusBadge>
                    )}
                  </span>
                  <span className="block break-words text-xs text-slate-600">
                    <span className="sr-only">, </span>
                    {voterRowLine(record, searchedFields).map((part, i) => (
                      <React.Fragment key={i}>
                        {i > 0 && " · "}
                        {/* Keep "ED 6" whole; long parts (addresses, emails) may wrap. */}
                        <span
                          className={
                            part.length <= 16 ? "whitespace-nowrap" : undefined
                          }
                        >
                          {part}
                        </span>
                      </React.Fragment>
                    ))}
                  </span>
                </span>
              </ListRow>
            </li>
          );
        })}
      </ul>
      {paging && remaining > 0 && (
        <div className="p-2 text-center">
          <Button
            ref={loadMoreRef}
            variant="ghost"
            size="sm"
            // Not `disabled`, which would drop focus while the page loads.
            aria-disabled={paging.loading}
            onClick={() => {
              if (paging.loading) return;
              focusFrom.current = records.length;
              paging.loadMore();
            }}
          >
            {paging.loading
              ? "Loading…"
              : `Load ${Math.min(PAGE_SIZE, remaining)} more`}
          </Button>
        </div>
      )}
    </>
  );
}
