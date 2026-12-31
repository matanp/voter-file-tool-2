"use client";
import React, { useMemo, useRef } from "react";

import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { LoadingRegion } from "~/components/ui/page-skeleton";
import { areaKey } from "~/lib/boundaries/boundaryFile";
import { cn } from "~/lib/utils";
import type { EdRollup } from "~/lib/validations/committee";
import { formatTownName } from "../gridModel";
import { EdSvg, type NamedOutline } from "./EdSvg";
import { MapLegend } from "./MapLegend";
import { MapPointer } from "./MapPointer";
import {
  committeeName,
  coverageMarks,
  isInView,
  matchShapes,
  zoomedOut,
  zoomName,
} from "./mapModel";
import { StreetsOrSvg } from "./streets/StreetsOrSvg";
import type { BoundaryFileState } from "./useBoundaryFile";
import type { LeaderCoverage } from "./useLeaderCoverage";

/** The part of the county the map shows; both null for all of it. */
export type MapZoom = { town: string | null; ld: number | null };

export type CommitteeMapProps = {
  boundaries: BoundaryFileState;
  onRetryBoundaries: () => void;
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
  /** Whether areas are outlined by Leader coverage. */
  markCoverage: boolean;
  onMarkCoverageChange: (marking: boolean) => void;
  /** The boundary file's name, to draw the map over streets; null for the SVG map. */
  streetsFor?: string | null;
};

/** Too small to use at county zoom, so it is also drawn enlarged. */
const CITY = "ROCHESTER";
const NO_AREAS: ReadonlySet<string> = new Set();
const WHOLE_COUNTY: MapZoom = { town: null, ld: null };

export function CommitteeMap({
  boundaries,
  onRetryBoundaries,
  rollups,
  matching,
  coverage,
  zoom: { town, ld },
  outlinedEds,
  selectedCommitteeId,
  onSelectCommittee,
  onZoom,
  markCoverage,
  onMarkCoverageChange,
  streetsFor = null,
}: CommitteeMapProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const file = boundaries.status === "ready" ? boundaries.file : null;

  const { shapes, missing } = useMemo(
    () => (file ? matchShapes(rollups, file) : { shapes: [], missing: [] }),
    [file, rollups],
  );
  const inView = useMemo(
    () => rollups.filter((r) => isInView(r, { town, ld }, outlinedEds)),
    [rollups, town, ld, outlinedEds],
  );
  const frame = useMemo(() => {
    const framed = shapes.filter((s) => isInView(s.rollup, { town, ld }, outlinedEds));
    return framed.length > 0 ? framed : shapes;
  }, [shapes, town, ld, outlinedEds]);
  const city = useMemo(
    () => shapes.filter((s) => s.rollup.cityTown === CITY),
    [shapes],
  );
  const towns = useMemo<NamedOutline[]>(
    () =>
      [...new Set(rollups.map((r) => r.cityTown))].flatMap((name) => {
        const outline = file?.towns[name];
        return outline ? [{ ...outline, name }] : [];
      }),
    [file, rollups],
  );
  const cityTowns = useMemo(() => towns.filter((t) => t.name === CITY), [towns]);
  const marks = useMemo(() => coverageMarks(rollups, coverage), [rollups, coverage]);
  const markedAreas = useMemo<NamedOutline[]>(
    () =>
      markCoverage
        ? [...marks.areas].flatMap((name) => {
            const outline = file?.areas[name];
            return outline ? [{ ...outline, name }] : [];
          })
        : [],
    [markCoverage, marks, file],
  );
  const cityAreas = useMemo(() => {
    const keys = new Set(city.map(({ rollup: r }) => areaKey(r.cityTown, r.legDistrict)));
    return markedAreas.filter((a) => keys.has(a.name));
  }, [city, markedAreas]);

  if (rollups.length === 0) return null;

  // The button pressed can go away, which would drop focus on the page body.
  const keepFocus = () => rootRef.current?.focus({ preventScroll: true });
  const zoomTo = (next: MapZoom) => {
    keepFocus();
    onZoom(next);
  };

  const hasOutlined = (outlinedEds?.size ?? 0) > 0;
  const wholeCounty = town === null && ld === null && !hasOutlined;
  const viewName = hasOutlined ? "the outlined area" : zoomName({ town, ld });
  const out = hasOutlined ? WHOLE_COUNTY : zoomedOut({ town, ld }, rollups);
  const showCity = wholeCounty && city.length > 0 && city.length < shapes.length;
  const selected = rollups.find((r) => r.committeeListId === selectedCommitteeId);
  const matchesInView = inView.some((r) => matching.has(r.committeeListId));
  const drawing = {
    matching,
    selectedCommitteeId,
    markDashed: marks.mark === "noLeader",
  };
  const label = `Map of seats filled in ${viewName ?? "the county"}. The counts by town and the List say the same in words.`;
  const pointer = { rollups, matching, coverage, onSelectCommittee };
  const svg = (
    <MapPointer
      {...pointer}
      className={cn(
        "flex flex-1 flex-col gap-2 p-2 lg:min-h-[380px] lg:flex-row",
        showCity ? "min-h-[600px]" : "min-h-[380px]",
      )}
    >
      <EdSvg
        {...drawing}
        label={label}
        shapes={shapes}
        frame={frame}
        towns={towns}
        names={wholeCounty ? "towns" : "eds"}
        outlinedEds={outlinedEds}
        markedAreas={markedAreas}
        className="flex-[3]"
      />
      {showCity && (
        <div className="flex min-h-0 min-w-0 flex-[2] flex-col rounded border">
          <button
            type="button"
            className="px-2 py-1 text-left text-xs font-medium underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
            onClick={() => zoomTo({ town: CITY, ld: null })}
          >
            {formatTownName(CITY)}, enlarged
          </button>
          <EdSvg
            {...drawing}
            label={`${formatTownName(CITY)}, enlarged`}
            shapes={city}
            frame={city}
            towns={cityTowns}
            names="none"
            markedAreas={cityAreas}
            className="flex-1"
          />
        </div>
      )}
    </MapPointer>
  );

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label="Election district map"
      tabIndex={-1}
      className="flex flex-1 flex-col focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
    >
      <div className="flex min-h-[46px] flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1 text-sm">
        <p data-open-committee className="min-w-0 flex-1">
          {selected ? (
            <>
              Open: <strong>{committeeName(selected)}</strong>
            </>
          ) : (
            selectedCommitteeId === null && (
              <span className="text-slate-600">
                Click an election district to open its committee.
              </span>
            )
          )}
        </p>
        {selected && (wholeCounty || !inView.includes(selected)) && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => zoomTo({ town: selected.cityTown, ld: null })}
          >
            Zoom to {formatTownName(selected.cityTown)}
          </Button>
        )}
        {!wholeCounty && (
          <Button size="sm" variant="outline" onClick={() => zoomTo(out)}>
            Zoom out to {zoomName(out) ?? "the county"}
          </Button>
        )}
      </div>
      <MapLegend
        rollups={rollups}
        inView={inView}
        matching={matching}
        coverage={coverage}
        marks={marks}
        marking={markCoverage}
        onMarkingChange={onMarkCoverageChange}
      />
      {/* Sticky, because the pane scrolls in a short window or beside a stacked enlargement. */}
      <div role="status" className="sticky top-0 z-10">
        {!matchesInView && (
          <p className="border-b bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {matching.size === 0 || viewName === null
              ? "No committees match. Try another ED number or town, or clear a filter."
              : `No committees match in ${viewName}. ${matching.size} ${matching.size === 1 ? "matches" : "match"} elsewhere.`}
          </p>
        )}
      </div>
      {missing.length > 0 && (
        <MissingCommittees missing={missing} onSelectCommittee={onSelectCommittee} />
      )}
      {boundaries.status === "error" && (
        <div role="alert" className="space-y-2 p-4 text-sm">
          <p className="text-danger-fg">
            Couldn&apos;t load the map. The List and the counts by town still work.
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              keepFocus();
              onRetryBoundaries();
            }}
          >
            Retry
          </Button>
        </div>
      )}
      {boundaries.status === "loading" && (
        <LoadingRegion label="Loading map…" className="p-2">
          <Skeleton className="h-80 w-full" />
        </LoadingRegion>
      )}
      {frame.length > 0 &&
        (streetsFor === null ? (
          svg
        ) : (
          <StreetsOrSvg
            // Another file starts over, with its own time limit.
            key={streetsFor}
            {...pointer}
            {...drawing}
            boundaryFile={streetsFor}
            label={label}
            shapes={shapes}
            frame={frame}
            markedAreas={markCoverage ? marks.areas : NO_AREAS}
            svg={svg}
          />
        ))}
    </div>
  );
}

function MissingCommittees({
  missing,
  onSelectCommittee,
}: {
  missing: EdRollup[];
  onSelectCommittee: (committeeListId: number) => void;
}) {
  return (
    <details className="border-b px-3 py-1.5 text-xs">
      <summary className="cursor-pointer text-amber-900">
        {missing.length === 1
          ? "1 committee isn't on the map"
          : `${missing.length} committees aren't on the map`}
      </summary>
      <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto">
        {missing.map((r) => (
          <li key={r.committeeListId}>
            <button
              type="button"
              className="underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
              onClick={() => onSelectCommittee(r.committeeListId)}
            >
              {committeeName(r)}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
