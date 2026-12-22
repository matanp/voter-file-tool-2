"use client";
import React from "react";

import type { EdRollup } from "~/lib/validations/committee";
import type { LeaderCoverage } from "./useLeaderCoverage";

/** The part of the county the map shows; both null for all of it. */
export type MapZoom = { town: string | null; ld: number | null };

export type CommitteeMapProps = {
  /** `CommitteeTerm.boundaryFile`, for `loadBoundaryFile`. */
  boundaryFile: string;
  /** Every committee in the user's scope, whatever the filters. */
  rollups: EdRollup[];
  /** `committeeListId`s that match the filters. Town and LD set the zoom, so they don't count. */
  matching: ReadonlySet<number>;
  coverage: LeaderCoverage;
  zoom: MapZoom;
  /** LTED codes to outline. When given, the map frames these instead of `zoom`. */
  outlinedEds?: ReadonlySet<number>;
  /** The open committee. It can be outside the zoom and the filters. */
  selectedCommitteeId: number | null;
  onSelectCommittee: (committeeListId: number) => void;
  onZoom: (zoom: MapZoom) => void;
};

/** Stands in for the map: says how many committees match, but draws nothing. */
export function CommitteeMap({ rollups, matching }: CommitteeMapProps) {
  if (rollups.length === 0) return null;
  return (
    <p className="m-auto p-6 text-center text-sm text-slate-600" role="status">
      {matching.size === 0
        ? "No committees match. Clear a filter to see more."
        : `${matching.size} of ${rollups.length} committees match the filters.`}
    </p>
  );
}
