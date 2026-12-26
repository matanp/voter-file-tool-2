"use client";
import React, { useId } from "react";
import { Search } from "lucide-react";

import {
  ListCollapseButton,
  type ListPaneControls,
} from "~/components/layout/ListDetailLayout";
import { ChipGroup, FilterChip } from "~/components/ui/filter-chip";
import { Input } from "~/components/ui/input";
import {
  formatTownName,
  type CommitteeGridFilters,
} from "./gridModel";
import { MemberSearchInput } from "./CommitteeMemberSearch";

export type CommitteeFiltersProps = {
  /** Towns in the caller's scope. */
  towns: string[];
  /** LDs offered for the current town (or all LDs when no town is chosen). */
  legDistricts: number[];
  value: CommitteeGridFilters;
  onTownChange: (town: string | null) => void;
  onLegDistrictChange: (ld: number | null) => void;
  onOnlyPendingChange: (on: boolean) => void;
  /** Local (non-URL) filters: search text and the other quick toggles. */
  onLocalChange: (
    patch: Partial<
      Pick<
        CommitteeGridFilters,
        "query" | "onlyOpenSeats" | "onlyMissingWeight"
      >
    >,
  ) => void;
  /** Desktop only: the list pane's hide toggle (renders when given). */
  collapseButton?: ListPaneControls["collapseButtonProps"];
  /**
   * `row`: one wrapping row, to leave room for the map. `memberSearchOnly`: for
   * a view the other filters don't change. Default `stacked`.
   */
  layout?: "stacked" | "row" | "memberSearchOnly";
  /** Member name search (Leader and up); the input renders when given. */
  memberSearch?: {
    value: string;
    onChange: (value: string) => void;
    resultsId?: string;
  };
};

const QUICK_FILTERS = [
  ["onlyOpenSeats", "Open seats"],
  ["onlyPending", "Pending"],
  ["onlyMissingWeight", "Missing weight"],
] as const;

export function CommitteeFilters({
  towns,
  legDistricts,
  value,
  onTownChange,
  onLegDistrictChange,
  onOnlyPendingChange,
  onLocalChange,
  collapseButton,
  memberSearch,
  layout = "stacked",
}: CommitteeFiltersProps) {
  const id = useId();
  const selectClass =
    "h-9 min-w-0 rounded-md border bg-white px-2 text-sm";
  const inRow = layout === "row";

  if (layout === "memberSearchOnly") {
    return memberSearch ? (
      <div className="border-b p-3" role="search">
        <MemberSearchInput {...memberSearch} />
      </div>
    ) : null;
  }

  return (
    <div
      className={
        inRow
          ? "flex flex-wrap items-center gap-2 border-b p-3"
          : "space-y-2 border-b p-3"
      }
      role="search"
    >
      {memberSearch && (
        <div className={inRow ? "min-w-[180px] flex-1" : undefined}>
          <MemberSearchInput {...memberSearch} />
        </div>
      )}
      <div className="flex gap-2">
        <label htmlFor={`${id}-town`} className="sr-only">
          Town
        </label>
        <select
          id={`${id}-town`}
          className={`${selectClass} ${inRow ? "w-32" : "flex-1"}`}
          value={value.town ?? ""}
          onChange={(e) => onTownChange(e.target.value || null)}
        >
          <option value="">All towns</option>
          {towns.map((t) => (
            <option key={t} value={t}>
              {formatTownName(t)}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-ld`} className="sr-only">
          Legislative district
        </label>
        <select
          id={`${id}-ld`}
          className={`${selectClass} w-28`}
          value={value.ld === null ? "" : String(value.ld)}
          onChange={(e) =>
            onLegDistrictChange(e.target.value ? Number(e.target.value) : null)
          }
        >
          <option value="">All LDs</option>
          {legDistricts.map((n) => (
            <option key={n} value={n}>
              LD {n}
            </option>
          ))}
        </select>
        {collapseButton && <ListCollapseButton {...collapseButton} />}
      </div>
      <div className={inRow ? "relative w-48" : "relative"}>
        <Search
          className="absolute left-2 top-2.5 h-4 w-4 text-slate-400"
          aria-hidden
        />
        <Input
          aria-label="Search by ED number or town"
          className="pl-8"
          placeholder="ED number or town"
          value={value.query}
          onChange={(e) => onLocalChange({ query: e.target.value })}
        />
      </div>
      <ChipGroup>
        {QUICK_FILTERS.map(([key, label]) => (
          <FilterChip
            key={key}
            pressed={value[key]}
            onPressedChange={(on) =>
              key === "onlyPending"
                ? onOnlyPendingChange(on)
                : onLocalChange({ [key]: on })
            }
          >
            {label}
          </FilterChip>
        ))}
      </ChipGroup>
    </div>
  );
}
