"use client";

import { useId } from "react";
import type {
  EligibilityFlagReason,
  EligibilityFlagStatus,
} from "@prisma/client";
import { Search } from "lucide-react";

import { formatTownName } from "~/app/committees/workspace/gridModel";
import {
  ListCollapseButton,
  type ListPaneControls,
} from "~/components/layout/ListDetailLayout";
import { ChipGroup, FilterChip } from "~/components/ui/filter-chip";
import { Input } from "~/components/ui/input";
import { hasLegDistrict } from "~/lib/committees/committeeRef";
import { FLAG_SEARCH_MAX_LENGTH } from "~/lib/validations/eligibilityFlags";
import {
  REASON_LABELS,
  STATUS_BADGE,
  type EligibilityFlagsResponse,
} from "./eligibilityFlagModel";

export type FlagFilters = {
  /** Null shows every status. */
  status: EligibilityFlagStatus | null;
  reason: EligibilityFlagReason | null;
  town: string | null;
  legDistrict: number | null;
  search: string;
};

const STATUSES = Object.keys(STATUS_BADGE) as EligibilityFlagStatus[];
const REASONS = Object.keys(REASON_LABELS) as EligibilityFlagReason[];
const selectClass = "h-9 min-w-0 rounded-md border bg-white px-2 text-sm";

export function EligibilityFlagFilters({
  value,
  onChange,
  data,
  collapseButton,
}: {
  value: FlagFilters;
  onChange: (patch: Partial<FlagFilters>) => void;
  /** Supplies the chip counts and the towns; null while first loading. */
  data: EligibilityFlagsResponse | null;
  /** Given only where the two panes sit side by side. */
  collapseButton?: ListPaneControls["collapseButtonProps"];
}) {
  const id = useId();
  const areas = data?.areas ?? [];
  const towns = [...new Set(areas.map((area) => area.cityTown))];
  const legDistricts = [
    ...new Set(
      areas
        .filter(
          (area) =>
            hasLegDistrict(area) &&
            (value.town === null || area.cityTown === value.town),
        )
        .map((area) => area.legDistrict),
    ),
  ].sort((a, b) => a - b);
  const allCount = data
    ? STATUSES.reduce((sum, status) => sum + data.statusCounts[status], 0)
    : undefined;

  return (
    <div className="space-y-2 border-b p-3" role="search">
      <div className="flex justify-between gap-2">
        <ChipGroup aria-label="Status">
          {STATUSES.map((status) => (
            <FilterChip
              key={status}
              pressed={value.status === status}
              onPressedChange={() => onChange({ status })}
              count={data?.statusCounts[status]}
            >
              {STATUS_BADGE[status].label}
            </FilterChip>
          ))}
          <FilterChip
            pressed={value.status === null}
            onPressedChange={() => onChange({ status: null })}
            count={allCount}
          >
            All
          </FilterChip>
        </ChipGroup>
        {collapseButton && <ListCollapseButton {...collapseButton} />}
      </div>
      <div className="flex gap-2">
        <label htmlFor={`${id}-town`} className="sr-only">
          Town
        </label>
        <select
          id={`${id}-town`}
          className={`${selectClass} flex-1`}
          value={value.town ?? ""}
          onChange={(event) =>
            onChange({ town: event.target.value || null, legDistrict: null })
          }
        >
          <option value="">All towns</option>
          {towns.map((town) => (
            <option key={town} value={town}>
              {formatTownName(town)}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-ld`} className="sr-only">
          Legislative district
        </label>
        <select
          id={`${id}-ld`}
          className={`${selectClass} w-28`}
          value={value.legDistrict ?? ""}
          onChange={(event) =>
            onChange({
              legDistrict: event.target.value
                ? Number(event.target.value)
                : null,
            })
          }
        >
          <option value="">All LDs</option>
          {legDistricts.map((legDistrict) => (
            <option key={legDistrict} value={legDistrict}>
              LD {legDistrict}
            </option>
          ))}
        </select>
      </div>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="absolute left-2 top-2.5 h-4 w-4 text-slate-400"
            aria-hidden
          />
          <Input
            aria-label="Search by member name or voter ID"
            className="h-9 pl-8"
            placeholder="Name or voter ID"
            maxLength={FLAG_SEARCH_MAX_LENGTH}
            value={value.search}
            onChange={(event) => onChange({ search: event.target.value })}
          />
        </div>
        <label htmlFor={`${id}-reason`} className="sr-only">
          Reason
        </label>
        <select
          id={`${id}-reason`}
          className={`${selectClass} w-36`}
          value={value.reason ?? ""}
          onChange={(event) =>
            onChange({
              reason: (event.target.value ||
                null) as EligibilityFlagReason | null,
            })
          }
        >
          <option value="">All reasons</option>
          {REASONS.map((reason) => (
            <option key={reason} value={reason}>
              {REASON_LABELS[reason]}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
