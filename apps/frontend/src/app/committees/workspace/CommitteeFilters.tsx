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
  /** Local (non-URL) filters: search text and quick toggles. */
  onLocalChange: (
    patch: Partial<
      Pick<
        CommitteeGridFilters,
        "query" | "onlyOpenSeats" | "onlyPending" | "onlyMissingWeight"
      >
    >,
  ) => void;
  /** Desktop only: the list pane's hide toggle (renders when given). */
  collapseButton?: ListPaneControls["collapseButtonProps"];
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
  onLocalChange,
  collapseButton,
  memberSearch,
}: CommitteeFiltersProps) {
  const id = useId();
  const selectClass =
    "h-9 min-w-0 rounded-md border bg-white px-2 text-sm";

  return (
    <div className="space-y-2 border-b p-3" role="search">
      {memberSearch && <MemberSearchInput {...memberSearch} />}
      <div className="flex gap-2">
        <label htmlFor={`${id}-town`} className="sr-only">
          Town
        </label>
        <select
          id={`${id}-town`}
          className={`${selectClass} flex-1`}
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
      <div className="relative">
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
            onPressedChange={(on) => onLocalChange({ [key]: on })}
          >
            {label}
          </FilterChip>
        ))}
      </ChipGroup>
    </div>
  );
}
