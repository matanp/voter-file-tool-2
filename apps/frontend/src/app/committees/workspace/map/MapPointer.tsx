"use client";
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { EdRollup } from "~/lib/validations/committee";
import { AreaCoverageText } from "./AreaCoverageText";
import { COMMITTEE_ATTRIBUTE } from "./EdSvg";
import { committeeName } from "./mapModel";
import type { LeaderCoverage } from "./useLeaderCoverage";

function svgCommitteeAt(event: React.MouseEvent): number | null {
  const shape =
    event.target instanceof Element
      ? event.target.closest(`[${COMMITTEE_ATTRIBUTE}]`)
      : null;
  return shape ? Number(shape.getAttribute(COMMITTEE_ATTRIBUTE)) : null;
}

export type MapPointerProps = {
  rollups: EdRollup[];
  matching: ReadonlySet<number>;
  coverage: LeaderCoverage;
  onSelectCommittee: (committeeListId: number) => void;
  /** The `committeeListId` under the pointer. By default, that of the SVG shape there. */
  committeeAt?: (event: React.MouseEvent) => number | null;
  className?: string;
  children: React.ReactNode;
};

/** Hover details beside the pointer, and opening an ED by click, for the drawings inside it. */
export function MapPointer({
  rollups,
  matching,
  coverage,
  onSelectCommittee,
  committeeAt = svgCommitteeAt,
  className,
  children,
}: MapPointerProps) {
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const byId = useMemo(
    () => new Map(rollups.map((r) => [r.committeeListId, r])),
    [rollups],
  );
  const hovered = hoveredId === null ? undefined : byId.get(hoveredId);

  const details = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const place = useCallback(() => {
    const el = details.current;
    if (!el) return;
    const { x, y } = pointer.current;
    const below = y + 18;
    const fitsBelow = below + el.offsetHeight <= window.innerHeight;
    el.style.left = `${Math.max(8, Math.min(x + 14, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${fitsBelow ? below : y - el.offsetHeight - 10}px`;
  }, []);
  useLayoutEffect(place, [hovered, coverage, place]);

  return (
    // Not a control: the table, the List and the member search open the same committees by keyboard.
    <div
      className={className}
      onPointerMove={(event) => {
        pointer.current = { x: event.clientX, y: event.clientY };
        setHoveredId(committeeAt(event));
        place();
      }}
      onPointerLeave={() => setHoveredId(null)}
      onClick={(event) => {
        const id = committeeAt(event);
        if (id !== null && matching.has(id)) onSelectCommittee(id);
      }}
    >
      {children}
      {hovered && (
        <div
          ref={details}
          data-map-details
          className="pointer-events-none fixed z-50 max-w-[260px] rounded border bg-white px-2 py-1 text-xs shadow-md [overflow-wrap:anywhere]"
        >
          <p className="font-semibold">{committeeName(hovered)}</p>
          <p>
            {hovered.filled} of {hovered.totalSeats} seats filled
            {hovered.pendingCount > 0 && ` · ${hovered.pendingCount} pending`}
          </p>
          <p>
            <AreaCoverageText coverage={coverage} area={hovered} />
          </p>
          {!matching.has(hovered.committeeListId) && (
            <p className="text-slate-600">Doesn&apos;t match the filters</p>
          )}
        </div>
      )}
    </div>
  );
}
