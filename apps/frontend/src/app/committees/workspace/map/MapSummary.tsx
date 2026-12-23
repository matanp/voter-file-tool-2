"use client";
import React from "react";

import { ListRowsSkeleton, LoadingRegion } from "~/components/ui/page-skeleton";
import { EmptyAreaList, type EmptyAreaListProps } from "./EmptyAreaList";
import { TownTable, type TownTableProps } from "./TownTable";

export type MapSummaryProps = TownTableProps & {
  /** `partial` while pages are still loading, `failed` when some never arrived. */
  committees: "complete" | "partial" | "failed";
  emptyAreas: Omit<EmptyAreaListProps, "coverage">;
};

/**
 * What the map view says in words: beside the map from `md` up, and on its own below. Every
 * part counts all committees, whatever the filters.
 */
export function MapSummary({ committees, emptyAreas, ...table }: MapSummaryProps) {
  // Totals of a partial grid would look final, so they wait for all of it.
  if (committees === "failed") {
    return (
      <p className="p-4 text-sm text-slate-600">
        The counts by town and the connected empty areas need every committee, and some didn&apos;t load.
      </p>
    );
  }
  if (committees === "partial") {
    return (
      <LoadingRegion label="Loading counts by town…">
        <ListRowsSkeleton rows={8} />
      </LoadingRegion>
    );
  }
  return (
    // `relative` keeps the rows' `sr-only` text, which is absolutely positioned, inside the
    // scrolling pane. Without it the page itself grows and scrolls.
    <div className="relative">
      <TownTable {...table} />
      <EmptyAreaList {...emptyAreas} coverage={table.coverage} />
    </div>
  );
}
