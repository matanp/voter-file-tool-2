"use client";
import React, { useCallback, useState } from "react";

import { formatTownName } from "~/app/committees/workspace/gridModel";
import { zoomName } from "~/app/committees/workspace/map/mapModel";
import {
  areaKey,
  type BoundaryFile,
  type BoundaryOutline,
} from "~/lib/boundaries/boundaryFile";
import type { SerializedInviteJurisdiction } from "~/lib/invites/display";
import { cn } from "~/lib/utils";

type Area = Pick<
  SerializedInviteJurisdiction,
  "id" | "cityTown" | "legDistrict"
>;
type AreaOutline = { area: Area; outline: BoundaryOutline };

/** The map shows at least this many metres, so a small area has towns around it to recognize. */
const MIN_SPAN = 15_000;
const ROOM_AROUND = 1.5;
/** In pixels, from an area's label point to its nearest edge. Thinner areas get a ring. */
const RING_BELOW = 5;
const RING_GAP = 8;

/**
 * Null when any area isn't in the file: a map of only some of a person's areas would tell them the
 * wrong thing.
 */
export function findAreaOutlines(
  file: BoundaryFile,
  areas: Area[],
): AreaOutline[] | null {
  const found = areas.flatMap((area) => {
    const outline =
      area.legDistrict === null
        ? file.towns[area.cityTown]
        : file.areas[areaKey(area.cityTown, area.legDistrict)];
    return outline ? [{ area, outline }] : [];
  });
  return found.length > 0 && found.length === areas.length ? found : null;
}

export function InviteAreaMap({
  file,
  outlines,
  className,
}: {
  file: BoundaryFile;
  /** Must not be empty. */
  outlines: AreaOutline[];
  className?: string;
}) {
  const [size, setSize] = useState({ width: 510, height: 260 });
  const observe = useCallback((el: SVGSVGElement | null) => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.contentRect;
      if (box && box.width > 0 && box.height > 0) {
        setSize({ width: box.width, height: box.height });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const boxes = outlines.map(({ outline }) => outline.b);
  const left = Math.min(...boxes.map((b) => b[0]));
  const top = Math.min(...boxes.map((b) => b[1]));
  const right = Math.max(...boxes.map((b) => b[2]));
  const bottom = Math.max(...boxes.map((b) => b[3]));
  const [centerX, centerY] = [(left + right) / 2, (top + bottom) / 2];
  /** Map metres per screen pixel, so text and rings keep a fixed size on screen. */
  const unit = Math.max(
    ((right - left) * ROOM_AROUND) / size.width,
    ((bottom - top) * ROOM_AROUND) / size.height,
    MIN_SPAN / Math.min(size.width, size.height),
  );
  const [width, height] = [size.width * unit, size.height * unit];

  const towns = Object.entries(file.towns);
  const ownTowns = new Set(outlines.map(({ area }) => area.cityTown));
  const labels: { town: string; x: number; y: number; halfWidth: number }[] = [];
  // The person's own towns come first, so a neighbor's name can't crowd theirs out.
  for (const [town, { b, c }] of [
    ...towns.filter(([name]) => ownTowns.has(name)),
    ...towns.filter(([name]) => !ownTowns.has(name)),
  ]) {
    const [x, y] = c;
    const halfWidth = town.length * 3.5 * unit;
    const fits =
      b[2] - b[0] > halfWidth * 2 &&
      Math.abs(x - centerX) < width / 2 - halfWidth &&
      Math.abs(y - centerY) < height / 2 - 8 * unit;
    const overlaps = labels.some(
      (l) =>
        Math.abs(l.x - x) < l.halfWidth + halfWidth + 6 * unit &&
        Math.abs(l.y - y) < 14 * unit,
    );
    if (fits && !overlaps) labels.push({ town, x, y, halfWidth });
  }
  const names = outlines.map(({ area }) =>
    zoomName({ town: area.cityTown, ld: area.legDistrict }),
  );

  return (
    <svg
      ref={observe}
      role="img"
      aria-label={`Map showing ${names.join(", ")}`}
      viewBox={`${centerX - width / 2} ${centerY - height / 2} ${width} ${height}`}
      className={cn("block bg-slate-50", className)}
    >
      {towns.map(([name, { d }]) => (
        <path
          key={name}
          d={d}
          fillRule="evenodd"
          fill="#fff"
          stroke="#94a3b8"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {outlines.map(({ area, outline }) => (
        <path
          key={area.id}
          data-invite-area={area.id}
          d={outline.d}
          fillRule="evenodd"
          fill="#2563eb"
          fillOpacity={0.8}
          stroke="#1e3a8a"
          strokeWidth={2}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {outlines
        .filter(({ outline }) => outline.c[2] / unit < RING_BELOW)
        .map(({ area, outline: { b } }) => (
          <circle
            key={area.id}
            data-invite-area-ring={area.id}
            cx={(b[0] + b[2]) / 2}
            cy={(b[1] + b[3]) / 2}
            r={Math.hypot(b[2] - b[0], b[3] - b[1]) / 2 + RING_GAP * unit}
            fill="none"
            stroke="#1e3a8a"
            strokeWidth={2.5}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      <g
        textAnchor="middle"
        dominantBaseline="central"
        fontWeight={600}
        fontSize={11 * unit}
        fill="#475569"
        paintOrder="stroke"
        strokeLinejoin="round"
        stroke="#fff"
        strokeWidth={3 * unit}
      >
        {labels.map(({ town, x, y }) => (
          <text key={town} x={x} y={y}>
            {formatTownName(town)}
          </text>
        ))}
      </g>
    </svg>
  );
}
