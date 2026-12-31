"use client";
import React, { useCallback, useId, useMemo, useState } from "react";
import { hasLegDistrict } from "@voter-file-tool/shared-validators";

import type { BoundaryOutline } from "~/lib/boundaries/boundaryFile";
import { cn } from "~/lib/utils";
import { formatTownName } from "../gridModel";
import {
  EMPTY_STRIPE,
  LEVEL_FILLS,
  ltedCode,
  NOT_MATCHING_FILL,
  seatLevel,
  type EdShape,
} from "./mapModel";

export type NamedOutline = BoundaryOutline & { name: string };

/** On each ED's path: its `committeeListId`. */
export const COMMITTEE_ATTRIBUTE = "data-map-committee";
const COVERAGE_STROKE = "#a21caf";
const OUTLINE_STROKE = "#0f172a";

export type EdSvgProps = {
  /** Accessible name. The EDs inside aren't exposed one by one. */
  label: string;
  shapes: EdShape[];
  /** What to fit; the other shapes are drawn faded. Must not be empty. */
  frame: EdShape[];
  towns: NamedOutline[];
  names: "towns" | "eds" | "none";
  /** `committeeListId`s. The rest are gray and don't open. */
  matching: ReadonlySet<number>;
  /** LTED codes to outline as one group. */
  outlinedEds?: ReadonlySet<number>;
  selectedCommitteeId: number | null;
  markedAreas: NamedOutline[];
  markDashed: boolean;
  className?: string;
};

function boundsOf(shapes: EdShape[]) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { b } of shapes) {
    left = Math.min(left, b[0]);
    top = Math.min(top, b[1]);
    right = Math.max(right, b[2]);
    bottom = Math.max(bottom, b[3]);
  }
  return { left, top, right, bottom };
}

export const EdSvg = React.memo(function EdSvg({
  label,
  shapes,
  frame,
  towns,
  names,
  matching,
  outlinedEds,
  selectedCommitteeId,
  markedAreas,
  markDashed,
  className,
}: EdSvgProps) {
  // React's ids hold characters that don't work inside `url(#…)`.
  const hatchId = `hatch-${useId().replace(/[^\w-]/g, "")}`;
  const [size, setSize] = useState({ width: 600, height: 450 });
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

  const { left, top, right, bottom } = boundsOf(frame);
  const pad = Math.max(right - left, bottom - top) * 0.03;
  const width = right - left + 2 * pad;
  const height = bottom - top + 2 * pad;
  /** Map metres per screen pixel, so text and hatching keep a fixed size on screen. */
  const unit = Math.max(width / size.width, height / size.height);

  const inFrame = useMemo(
    () => new Set(frame.map((s) => s.rollup.committeeListId)),
    [frame],
  );
  const isOutlined = (s: EdShape) =>
    outlinedEds?.has(ltedCode(s.rollup)) ?? false;
  const outlined = shapes.filter(isOutlined);
  const selected = shapes.find(
    (s) => s.rollup.committeeListId === selectedCommitteeId,
  );

  const drawEd = ({ rollup, d }: EdShape) => {
    const id = rollup.committeeListId;
    const matches = matching.has(id);
    const level = seatLevel(rollup);
    return (
      <path
        key={id}
        {...{ [COMMITTEE_ATTRIBUTE]: id }}
        d={d}
        fillRule="evenodd"
        fill={
          !matches
            ? NOT_MATCHING_FILL
            : level === 0
              ? `url(#${hatchId})`
              : LEVEL_FILLS[level]
        }
        stroke="#64748b"
        strokeWidth={names === "eds" ? 1 : 0.5}
        vectorEffect="non-scaling-stroke"
        opacity={inFrame.has(id) ? 1 : 0.3}
        className={matches ? "cursor-pointer hover:opacity-70" : undefined}
      />
    );
  };

  return (
    // The SVG is out of the layout, so its own proportions never size the pane.
    <div className={cn("relative min-h-0 min-w-0", className)}>
      <svg
        ref={observe}
        role="img"
        aria-label={label}
        viewBox={`${left - pad} ${top - pad} ${width} ${height}`}
        className="absolute inset-0 h-full w-full overflow-hidden"
      >
        <pattern
          id={hatchId}
          width={6 * unit}
          height={6 * unit}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width={6 * unit} height={6 * unit} fill={LEVEL_FILLS[0]} />
          <rect width={1.5 * unit} height={6 * unit} fill={EMPTY_STRIPE} />
        </pattern>
        {shapes.filter((s) => !isOutlined(s)).map(drawEd)}
        {/* The group's own EDs then cover the inner half, leaving a line around the group only. */}
        <g fill="none" pointerEvents="none">
          {outlined.map((s) => (
            <path
              key={s.rollup.committeeListId}
              data-outlined-ed={ltedCode(s.rollup)}
              d={s.d}
              stroke={OUTLINE_STROKE}
              strokeWidth={9}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>
        {outlined.map(drawEd)}
        <g fill="none" pointerEvents="none">
          {towns.map((t) => (
            <path
              key={t.name}
              data-town-border={t.name}
              d={t.d}
              stroke={OUTLINE_STROKE}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {markedAreas.map((a) => (
            <path
              key={a.name}
              data-marked-area={a.name}
              d={a.d}
              stroke={COVERAGE_STROKE}
              strokeWidth={4}
              strokeDasharray={markDashed ? "7 4" : undefined}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {selected &&
            (
              [
                ["#fff", 6],
                ["#000", 3],
              ] as const
            ).map(([stroke, strokeWidth]) => (
              <path
                key={stroke}
                data-selected-ed={selected.rollup.committeeListId}
                d={selected.d}
                stroke={stroke}
                strokeWidth={strokeWidth}
                vectorEffect="non-scaling-stroke"
              />
            ))}
        </g>
        {/* Names never take the pointer, so the EDs under them can be opened. */}
        <g
          data-map-names
          pointerEvents="none"
          aria-hidden
          textAnchor="middle"
          dominantBaseline="central"
          fontWeight={600}
          fill="#0f172a"
          stroke="#fff"
          strokeWidth={3 * unit}
          strokeLinejoin="round"
          paintOrder="stroke"
        >
          {names === "towns" && townNames(towns, unit, size.width)}
          {names === "eds" && edNumbers(frame, unit)}
        </g>
      </svg>
    </div>
  );
});

function townNames(towns: NamedOutline[], unit: number, widthPx: number) {
  return towns
    .filter((t) => (t.b[2] - t.b[0]) / unit > t.name.length * 4)
    .map((t) => (
      <text
        key={t.name}
        x={t.c[0]}
        y={t.c[1]}
        fontSize={(widthPx < 450 ? 9 : 11) * unit}
      >
        {formatTownName(t.name)}
      </text>
    ));
}

/** Leaves out numbers that wouldn't fit; pointing at the ED still names it. */
function edNumbers(frame: EdShape[], unit: number) {
  const severalLds = new Set(frame.map((s) => s.rollup.legDistrict)).size > 1;
  return frame.map(({ rollup: r, c }) => {
    const name = severalLds && hasLegDistrict(r)
      ? `${r.legDistrict}-${r.electionDistrict}`
      : String(r.electionDistrict);
    if (c[2] / unit < 4 + name.length * 1.7) return null;
    return (
      <text key={r.committeeListId} x={c[0]} y={c[1]} fontSize={10 * unit}>
        {name}
      </text>
    );
  });
}
