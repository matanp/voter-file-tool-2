"use client";
import React from "react";

import { FilterChip } from "~/components/ui/filter-chip";
import type { EdRollup } from "~/lib/validations/committee";
import {
  EMPTY_STRIPE,
  LEVEL_FILLS,
  levelLabels,
  NOT_MATCHING_FILL,
  SEAT_LEVELS,
  seatLevel,
  type CoverageMarks,
} from "./mapModel";
import type { LeaderCoverage } from "./useLeaderCoverage";

function Swatch({ fill, hatched = false }: { fill: string; hatched?: boolean }) {
  return (
    <svg width="14" height="14" aria-hidden className="shrink-0">
      <rect width="14" height="14" fill={fill} stroke="#475569" />
      {hatched && (
        <path d="M0 7L7 0M0 14L14 0M7 14L14 7" stroke={EMPTY_STRIPE} strokeWidth="1.5" />
      )}
    </svg>
  );
}

export function MapLegend({
  rollups,
  inView,
  matching,
  coverage,
  marks,
  marking,
  onMarkingChange,
}: {
  /** Every committee, so zooming never rewords the shades. */
  rollups: EdRollup[];
  /** Those the map frames. The ones that also match are counted, drawn or not. */
  inView: EdRollup[];
  matching: ReadonlySet<number>;
  coverage: LeaderCoverage;
  marks: CoverageMarks;
  marking: boolean;
  onMarkingChange: (marking: boolean) => void;
}) {
  const labels = levelLabels(rollups);
  const counted = inView.filter((r) => matching.has(r.committeeListId));
  const notMatching = inView.length - counted.length;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-xs">
      <ul aria-label="Seats filled" className="contents">
        {SEAT_LEVELS.map((level) => (
          <li key={level} className="inline-flex items-center gap-1">
            <Swatch fill={LEVEL_FILLS[level]} hatched={level === 0} />
            {labels[level]} ({counted.filter((r) => seatLevel(r) === level).length})
          </li>
        ))}
        {notMatching > 0 && (
          <li className="inline-flex items-center gap-1">
            <Swatch fill={NOT_MATCHING_FILL} />
            Doesn&apos;t match ({notMatching})
          </li>
        )}
      </ul>
      {coverage.status === "ready" && marks.mark !== null ? (
        <FilterChip pressed={marking} onPressedChange={onMarkingChange}>
          {marks.mark === "hasLeader"
            ? `Mark areas with a Leader (${marks.hasLeader} of ${marks.total})`
            : `Mark areas with no Leader (${marks.noLeader} of ${marks.total})`}
        </FilterChip>
      ) : (
        <span className="text-slate-600">{coverageWords(coverage, marks)}</span>
      )}
    </div>
  );
}

function coverageWords(coverage: LeaderCoverage, marks: CoverageMarks): string {
  if (coverage.status === "loading") return "Loading Leaders…";
  if (coverage.status === "error") return "Leaders not loaded";
  if (marks.unknown > 0) return `Leader not known for ${marks.unknown} of ${marks.total} areas`;
  if (marks.hasLeader === marks.total) return "Every area has a Leader";
  return marks.hasLeader === 0
    ? "No area has a Leader yet"
    : "Every area has a Leader or an open invite";
}
