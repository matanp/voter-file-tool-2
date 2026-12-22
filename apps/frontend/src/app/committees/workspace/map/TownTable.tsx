"use client";
import React, { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import type { EdRollup } from "~/lib/validations/committee";
import { formatTownName } from "../gridModel";
import { AreaCoverageText } from "./AreaCoverageText";
import type { MapZoom } from "./CommitteeMap";
import {
  buildTownRows,
  sortRows,
  sumCounts,
  type TownTableCounts,
  type TownTableSort,
} from "./townTableModel";
import type { LeaderCoverage } from "./useLeaderCoverage";

export const TOWN_TABLE_HEADING_ID = "by-town-heading";

const COLUMNS = [
  ["empty", "Empty committees"],
  ["openSeats", "Open seats"],
  ["noLeader", "Committees with no Leader"],
] as const;

const FOCUS =
  "rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600";

export type TownTableProps = {
  /** Every committee in the user's scope, whatever the filters. */
  rollups: EdRollup[];
  coverage: LeaderCoverage;
  onRetryCoverage: () => void;
  zoom: MapZoom;
  onPick: (zoom: MapZoom) => void;
  /** `zoom`: picking a place zooms the map, and picking it again zooms out. `list`: it opens the List there. */
  pickOpens: "zoom" | "list";
};

export function TownTable({
  rollups,
  coverage,
  onRetryCoverage,
  zoom,
  onPick,
  pickOpens,
}: TownTableProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [sort, setSort] = useState<TownTableSort>({
    key: "empty",
    direction: "descending",
  });
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const setExpanded = (town: string, expanded: boolean) =>
    setToggled((prev) => new Map(prev).set(town, expanded));
  const rows = useMemo(() => buildTownRows(rollups, coverage), [rollups, coverage]);
  const sorted = useMemo(
    () =>
      sortRows(rows, sort).map((row) => ({
        ...row,
        areas: sortRows(row.areas, sort),
      })),
    [rows, sort],
  );

  const pickButton = (label: string, target: MapZoom, zoomedOut: MapZoom) => {
    const current = zoom.town === target.town && zoom.ld === target.ld;
    return (
      <button
        type="button"
        aria-pressed={pickOpens === "zoom" ? current : undefined}
        onClick={() => {
          // Zooming out must not collapse the LD row that has focus.
          if (target.town !== null && target.ld !== null) {
            setExpanded(target.town, true);
          }
          onPick(pickOpens === "zoom" && current ? zoomedOut : target);
        }}
        className={cn("text-left underline", FOCUS, current && "font-semibold")}
      >
        {label}
      </button>
    );
  };

  return (
    <div className="p-4 text-sm">
      <h2
        id={TOWN_TABLE_HEADING_ID}
        ref={headingRef}
        tabIndex={-1}
        className="text-lg font-semibold focus:outline-none"
      >
        By town
      </h2>
      <p className="mb-2 text-slate-600">
        Counts every committee, whatever the filters.{" "}
        {pickOpens === "zoom"
          ? "Pick a town to zoom to it."
          : "Pick a town to see its committees in the List."}
      </p>
      {coverage.status === "error" && (
        <div role="alert" className="mb-2 space-y-2 rounded-md border p-3">
          <p className="text-danger-fg">
            Couldn&apos;t load who the Leaders are. Try again in a moment.
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              // This button goes away while loading; keep focus next to it.
              headingRef.current?.focus();
              onRetryCoverage();
            }}
          >
            Retry
          </Button>
        </div>
      )}
      <table className="w-full" aria-labelledby={TOWN_TABLE_HEADING_ID}>
        <thead>
          <tr className="border-b align-bottom">
            <th scope="col" className="w-[36%] py-1 text-left font-medium">
              Town
            </th>
            {COLUMNS.map(([key, label]) => {
              const active = sort.key === key;
              return (
                <th
                  key={key}
                  scope="col"
                  aria-sort={active ? sort.direction : "none"}
                  className="py-1 pl-3 text-right font-medium"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setSort({
                        key,
                        direction:
                          active && sort.direction === "descending"
                            ? "ascending"
                            : "descending",
                      })
                    }
                    className={cn(
                      "text-right",
                      FOCUS,
                      !active && "text-slate-600 underline",
                    )}
                  >
                    {label}
                    {active && (
                      <span aria-hidden>
                        {sort.direction === "descending" ? " ↓" : " ↑"}
                      </span>
                    )}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((town) => {
            const name = formatTownName(town.cityTown);
            const onlyArea = town.areas.length === 1 ? town.areas[0] : undefined;
            const expanded =
              !onlyArea &&
              (toggled.get(town.cityTown) ??
                (zoom.town === town.cityTown && zoom.ld !== null));
            return (
              <React.Fragment key={town.cityTown}>
                <tr
                  className={cn(
                    "border-b align-top",
                    zoom.town === town.cityTown &&
                      (zoom.ld === null || onlyArea) &&
                      "bg-blue-50",
                  )}
                >
                  <th scope="row" className="py-1.5 text-left font-normal">
                    <span className="flex items-start gap-1">
                      {onlyArea ? (
                        <span className="w-5 shrink-0" />
                      ) : (
                        <button
                          type="button"
                          aria-expanded={expanded}
                          aria-label={`${name} by legislative district`}
                          onClick={() => setExpanded(town.cityTown, !expanded)}
                          className={cn("mt-0.5 w-5 shrink-0", FOCUS)}
                        >
                          {expanded ? (
                            <ChevronDown className="h-4 w-4" aria-hidden />
                          ) : (
                            <ChevronRight className="h-4 w-4" aria-hidden />
                          )}
                        </button>
                      )}
                      <span className="min-w-0">
                        {pickButton(
                          name,
                          { town: town.cityTown, ld: null },
                          { town: null, ld: null },
                        )}
                        <span className="block text-xs [overflow-wrap:anywhere] text-slate-600">
                          {onlyArea ? (
                            <>
                              LD {onlyArea.legDistrict} ·{" "}
                              <AreaCoverageText coverage={coverage} area={onlyArea} />
                            </>
                          ) : (
                            `${town.areas.length} LDs`
                          )}
                        </span>
                      </span>
                    </span>
                  </th>
                  <CountCells counts={town} />
                </tr>
                {expanded &&
                  town.areas.map((area) => (
                    <tr
                      key={area.legDistrict}
                      className={cn(
                        "border-b align-top",
                        zoom.town === area.cityTown && zoom.ld === area.legDistrict
                          ? "bg-blue-50"
                          : "bg-slate-50",
                      )}
                    >
                      <th scope="row" className="py-1.5 pl-6 text-left font-normal">
                        <span className="sr-only">{name} </span>
                        {pickButton(
                          `LD ${area.legDistrict}`,
                          { town: area.cityTown, ld: area.legDistrict },
                          { town: area.cityTown, ld: null },
                        )}
                        <span className="block text-xs [overflow-wrap:anywhere] text-slate-600">
                          <AreaCoverageText coverage={coverage} area={area} />
                        </span>
                      </th>
                      <CountCells counts={area} />
                    </tr>
                  ))}
              </React.Fragment>
            );
          })}
        </tbody>
        <tfoot className="font-medium">
          <tr>
            <th scope="row" className="py-1.5 text-left font-medium">
              Total
            </th>
            <CountCells counts={sumCounts(rows)} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function CountCells({ counts }: { counts: TownTableCounts }) {
  return COLUMNS.map(([key]) => (
    <td key={key} className="whitespace-nowrap py-1.5 pl-3 text-right tabular-nums">
      {counts[key] === null ? (
        <>
          <span aria-hidden>–</span>
          <span className="sr-only">Not known</span>
        </>
      ) : (
        <>
          {counts[key]}
          {key !== "openSeats" && (
            <span className="text-slate-600"> of {counts.committees}</span>
          )}
        </>
      )}
    </td>
  ));
}
