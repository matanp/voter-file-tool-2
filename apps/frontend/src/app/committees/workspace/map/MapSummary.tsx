"use client";
import React from "react";

import { ListRowsSkeleton, LoadingRegion } from "~/components/ui/page-skeleton";
import { TownTable, type TownTableProps } from "./TownTable";

export type MapSummaryProps = TownTableProps & {
  /** `partial` while pages are still loading, `failed` when some never arrived. */
  committees: "complete" | "partial" | "failed";
};

/**
 * What the map view says in words: beside the map from `md` up, and on its own below. Text about
 * every committee, such as the connected empty areas, goes under the table.
 */
export function MapSummary({ committees, ...table }: MapSummaryProps) {
  // Totals of a partial grid would look final, so they wait for all of it.
  if (committees === "failed") {
    return (
      <p className="p-4 text-sm text-slate-600">
        The counts by town need every committee, and some didn&apos;t load.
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
  return <TownTable {...table} />;
}
