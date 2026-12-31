"use client";
import React, { useId, useRef } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { hasLegDistrict } from "@voter-file-tool/shared-validators";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import type { EdRollup } from "~/lib/validations/committee";
import { formatTownName } from "../gridModel";
import { AreaCoverageLinks } from "./AreaCoverageLinks";
import { AreaCoverageText } from "./AreaCoverageText";
import {
  coverageSummary,
  groupByDistrict,
  type EmptyArea,
  type EmptyAreas,
} from "./emptyAreasModel";
import { ltedCode } from "~/lib/boundaries/boundaryFile";
import { areaPlace } from "./townTableModel";
import type { LeaderCoverage } from "./useLeaderCoverage";
import type { ExpandedEds } from "./useExpandedEds";

const FOCUS =
  "rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600";

export type EmptyAreaListProps = {
  /** `loading` and `error` are about the boundary file, which says what borders what. */
  areas: { status: "loading" | "error" } | ({ status: "ready" } & EmptyAreas);
  onRetry: () => void;
  coverage: LeaderCoverage;
  chosen: EmptyArea | null;
  /** Zooms the map to an area, or out again with null. Left out where no map is drawn. */
  onChoose?: (area: EmptyArea | null) => void;
  expanded: ExpandedEds;
  onSelectCommittee: (committeeListId: number) => void;
};

/** The groups of empty committees that border each other, which the map otherwise only shows. */
export function EmptyAreaList({
  areas,
  onRetry,
  coverage,
  chosen,
  onChoose,
  expanded,
  onSelectCommittee,
}: EmptyAreaListProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const rowProps = { coverage, expanded, onSelectCommittee };
  return (
    <section aria-labelledby={headingId} className="p-4 pt-2 text-sm">
      <h2
        id={headingId}
        ref={headingRef}
        tabIndex={-1}
        className="text-lg font-semibold focus:outline-none"
      >
        Connected empty areas
      </h2>
      {areas.status === "loading" && (
        <p role="status" className="text-slate-600">
          Loading which committees border each other…
        </p>
      )}
      {areas.status === "error" && (
        <div role="alert" className="mt-2 space-y-2 rounded-md border p-3">
          <p className="text-danger-fg">
            Couldn&apos;t load which committees border each other. Try again in a
            moment.
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              // This button goes away while loading; keep focus next to it.
              headingRef.current?.focus();
              onRetry();
            }}
          >
            Retry
          </Button>
        </div>
      )}
      {areas.status === "ready" && (
        <>
          <p className="mb-2 text-slate-600">
            Empty committees that border each other, largest group first.
            {onChoose && areas.connected.length > 0 && " Pick one to zoom to it."}
          </p>
          <ul className="border-t">
            {areas.connected.map((area) => (
              <Row
                key={area.committees[0]?.committeeListId}
                {...rowProps}
                committees={area.committees}
                title={`${area.committees.length} empty committees`}
                towns={area.towns}
                current={area === chosen}
                {...(onChoose
                  ? { onPick: () => onChoose(area === chosen ? null : area) }
                  : {})}
              />
            ))}
            {areas.alone.length > 0 && (
              <Row
                {...rowProps}
                committees={areas.alone}
                title={`${areas.alone.length}${areas.connected.length > 0 ? " more" : ""} with no empty neighbor`}
              />
            )}
            {areas.unplaced.length > 0 && (
              <Row
                {...rowProps}
                committees={areas.unplaced}
                title={`${areas.unplaced.length} not on the map: neighbors not known`}
              />
            )}
          </ul>
          {areas.connected.length + areas.alone.length + areas.unplaced.length ===
            0 && <p className="pt-2">No committee is empty.</p>}
        </>
      )}
    </section>
  );
}

function Row({
  committees,
  title,
  towns,
  current = false,
  onPick,
  coverage,
  expanded,
  onSelectCommittee,
}: {
  committees: EdRollup[];
  title: string;
  /** Given for a connected area, whose towns and coverage are then summed up. */
  towns?: EmptyArea["towns"];
  current?: boolean;
  onPick?: () => void;
} & Pick<EmptyAreaListProps, "coverage" | "expanded" | "onSelectCommittee">) {
  const id = useId();
  const codes = committees.map(ltedCode);
  const open = expanded.isExpanded(codes);
  const toggle = () => expanded.setExpanded(codes, !open);
  const districts = groupByDistrict(committees);
  const [only] = districts.length === 1 ? districts : [];
  const Chevron = open ? ChevronDown : ChevronRight;
  // Areas can be the same size, so the towns are part of each button's name.
  const named = towns ? `${id}-title ${id}-towns` : `${id}-title`;
  return (
    <li className={cn("border-b py-1.5", current && "bg-blue-50")}>
      <div className="flex items-start gap-1">
        {onPick && (
          <button
            type="button"
            aria-expanded={open}
            aria-labelledby={`${id}-list ${named}`}
            onClick={toggle}
            className={cn("mt-0.5 w-5 shrink-0", FOCUS)}
          >
            <span id={`${id}-list`} className="sr-only">
              List the committees:
            </span>
            <Chevron className="h-4 w-4" aria-hidden />
          </button>
        )}
        <div className="min-w-0">
          <button
            type="button"
            aria-labelledby={named}
            {...(onPick
              ? { "aria-pressed": current, onClick: onPick }
              : { "aria-expanded": open, onClick: toggle })}
            className={cn(
              "flex items-start gap-1 text-left",
              FOCUS,
              current && "font-semibold",
            )}
          >
            {!onPick && (
              <Chevron className="mt-0.5 h-4 w-5 shrink-0" aria-hidden />
            )}
            <span id={`${id}-title`} className="underline">
              {title}
            </span>
          </button>
          {towns && (
            <div className={cn(!onPick && "pl-6")}>
              <p id={`${id}-towns`}>
                {towns
                  .map(({ cityTown, count }) => `${formatTownName(cityTown)} ${count}`)
                  .join(", ")}
              </p>
              <p className="text-xs [overflow-wrap:anywhere] text-slate-600">
                {only ? (
                  <>
                    {hasLegDistrict(only) && <>LD {only.legDistrict} · </>}
                    <AreaCoverageLinks coverage={coverage} area={only} />
                  </>
                ) : (
                  coverageSummary(coverage, districts)
                )}
              </p>
            </div>
          )}
        </div>
      </div>
      {open && (
        <ul className="space-y-2 py-2 pl-6">
          {districts.map((district) => {
            const place = areaPlace(district);
            return (
              <li key={place}>
                <p className="[overflow-wrap:anywhere]">
                  {place}
                  <span className="text-xs text-slate-600">
                    {" "}
                    ·{" "}
                    {towns && only ? (
                      // The line above already has this area's link.
                      <AreaCoverageText coverage={coverage} area={district} />
                    ) : (
                      <AreaCoverageLinks coverage={coverage} area={district} />
                    )}
                  </span>
                </p>
                <ul className="flex flex-wrap gap-x-3">
                  {district.committees.map((c) => (
                    <li key={c.committeeListId}>
                      <button
                        type="button"
                        aria-label={`ED ${c.electionDistrict}, ${place}`}
                        onClick={() => onSelectCommittee(c.committeeListId)}
                        className={cn("py-1 underline", FOCUS)}
                      >
                        ED {c.electionDistrict}
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
