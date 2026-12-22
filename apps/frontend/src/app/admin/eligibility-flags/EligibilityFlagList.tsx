"use client";

import { useEffect, useRef } from "react";

import { Button } from "~/components/ui/button";
import { GroupedList, ListRow } from "~/components/ui/grouped-list";
import { StatusBadge } from "~/components/ui/status-badge";
import { formatTownName } from "~/app/committees/workspace/gridModel";
import {
  districtLabel,
  flagMemberName,
  groupFlags,
  REASON_LABELS,
  STATUS_BADGE,
  type EligibilityFlagListItem,
  type EligibilityFlagsResponse,
} from "./eligibilityFlagModel";
import {
  isMissingCommitteeDistrict,
  summarizeEligibilityFlag,
} from "./eligibilityFlagSummary";

const rowId = (flagId: string) => `eligibility-flag-${flagId}`;

/** Focuses a flag's row; false if it isn't in the list (or its town is collapsed). */
export function focusFlagRow(flagId: string | undefined): boolean {
  const row = flagId ? document.getElementById(rowId(flagId)) : null;
  row?.focus();
  return row !== null;
}

interface EligibilityFlagListProps {
  data: EligibilityFlagsResponse;
  selectedId: string | null;
  onSelect: (flag: EligibilityFlagListItem) => void;
  /** Show each flag's status, when the list mixes them. */
  showStatus: boolean;
  /** How many more rows the next request brings; 0 hides the button. */
  nextPageSize: number;
  loadingMore: boolean;
  onLoadMore: () => void;
}

/** Flags under collapsible towns, then their committee, with a count on each. */
export function EligibilityFlagList({
  data,
  selectedId,
  onSelect,
  showStatus,
  nextPageSize,
  loadingMore,
  onLoadMore,
}: EligibilityFlagListProps) {
  // The last page removes the button under the user's focus, so each page moves
  // focus to its first new row, unless the user has since gone elsewhere.
  const focusFrom = useRef<number | null>(null);
  const loadMoreRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const index = focusFrom.current;
    const first = index === null ? undefined : data.flags[index];
    if (!first) return;
    focusFrom.current = null;
    const active = document.activeElement;
    if (active === document.body || active === loadMoreRef.current) {
      focusFlagRow(first.id);
    }
  }, [data.flags]);

  return (
    // `relative` keeps sr-only text inside the scroll area.
    <div className="relative">
      <GroupedList
        idPrefix="eligibility-flags"
        groups={groupFlags(data.flags, data.committees).map((town) => ({
          key: town.town,
          label: formatTownName(town.town),
          meta: flagCount(town.count),
          items: town.committees,
        }))}
        getItemKey={(committee) => committee.committeeListId}
        renderItem={(committee) => {
          const headingId = `eligibility-flags-ed-${committee.committeeListId}`;
          return (
            <>
              <h3
                id={headingId}
                className="flex justify-between gap-2 border-b border-slate-100 px-3 py-1 text-xs font-medium text-slate-600"
              >
                {districtLabel(committee)}
                <span className="font-normal tabular-nums text-slate-500">
                  {flagCount(committee.count)}
                </span>
              </h3>
              <ul aria-labelledby={headingId}>
                {committee.flags.map((flag) => (
                  <li key={flag.id}>
                    <FlagRow
                      flag={flag}
                      selected={flag.id === selectedId}
                      showStatus={showStatus}
                      onSelect={onSelect}
                    />
                  </li>
                ))}
              </ul>
            </>
          );
        }}
      />
      {nextPageSize > 0 && (
        <div className="p-2 text-center">
          <Button
            ref={loadMoreRef}
            variant="ghost"
            size="sm"
            // Not `disabled`, which would drop focus while the rows load.
            aria-disabled={loadingMore}
            onClick={() => {
              if (loadingMore) return;
              focusFrom.current = data.flags.length;
              onLoadMore();
            }}
          >
            {loadingMore ? "Loading…" : `Load ${nextPageSize} more`}
          </Button>
        </div>
      )}
      {nextPageSize === 0 && data.total > data.flags.length && (
        <p className="p-3 text-center text-xs text-slate-600">
          Showing the first {data.flags.length.toLocaleString()} of{" "}
          {data.total.toLocaleString()}. Use the filters to see the rest.
        </p>
      )}
    </div>
  );
}

const flagCount = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? "flag" : "flags"}`;

function FlagRow({
  flag,
  selected,
  showStatus,
  onSelect,
}: {
  flag: EligibilityFlagListItem;
  selected: boolean;
  showStatus: boolean;
  onSelect: (flag: EligibilityFlagListItem) => void;
}) {
  const voterDistrict = flag.membership.voterRecord?.stateAssmblyDistrict;
  return (
    <ListRow
      id={rowId(flag.id)}
      data-flag-id={flag.id}
      selected={selected}
      onClick={() => onSelect(flag)}
      meta={
        showStatus && (
          <StatusBadge
            tone={STATUS_BADGE[flag.status].tone}
            className="px-1.5 py-0"
          >
            <span className="sr-only">, </span>
            {STATUS_BADGE[flag.status].label}
          </StatusBadge>
        )
      }
    >
      <span className="min-w-0 flex-1">
        <span className="block break-words font-medium">
          {flagMemberName(flag)}
        </span>
        <span className="block break-words text-xs text-slate-600">
          <span className="sr-only">, </span>
          {/* The banner states the shared cause once, so these rows don't. */}
          {isMissingCommitteeDistrict(flag) ? (
            `Voter's AD: ${voterDistrict?.trim() ? voterDistrict : "none on file"}`
          ) : (
            <>
              {REASON_LABELS[flag.reason]}
              <span className="block">{summarizeEligibilityFlag(flag)}</span>
            </>
          )}
        </span>
      </span>
    </ListRow>
  );
}
