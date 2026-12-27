"use client";
import React, { useCallback, useState } from "react";

import { formatTownName } from "~/app/committees/workspace/gridModel";
import { zoomName } from "~/app/committees/workspace/map/mapModel";
import type { BoundaryFile } from "~/lib/boundaries/boundaryFile";
import { cn } from "~/lib/utils";
import { layOutInviteMap, type AreaOutline } from "./inviteAreaMapModel";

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

  const { left, top, width, height, unit, rings, names } = layOutInviteMap(
    file,
    outlines,
    size,
  );
  const areaNames = outlines.map(({ area }) =>
    zoomName({ town: area.cityTown, ld: area.legDistrict }),
  );

  return (
    <svg
      ref={observe}
      role="img"
      aria-label={`Map showing ${areaNames.join(", ")}`}
      viewBox={`${left} ${top} ${width} ${height}`}
      className={cn("block bg-slate-50", className)}
    >
      {Object.entries(file.towns).map(([name, { d }]) => (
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
      {rings.map(({ id, x, y, r }) => (
        <circle
          key={id}
          data-invite-area-ring={id}
          cx={x}
          cy={y}
          r={r}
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
        {names.map(({ town, x, y }) => (
          <text key={town} x={x} y={y}>
            {formatTownName(town)}
          </text>
        ))}
      </g>
    </svg>
  );
}
