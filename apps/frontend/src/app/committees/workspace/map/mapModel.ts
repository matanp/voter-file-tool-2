import { legDistrictLabel, committeeLabelParts } from "@voter-file-tool/shared-validators";
import {
  areaKey,
  type BoundaryFile,
  type BoundaryOutline,
} from "~/lib/boundaries/boundaryFile";
import type { CoverageArea } from "~/lib/committees/leaderCoverage";
import type { EdRollup } from "~/lib/validations/committee";
import { formatTownName, openSeats } from "../gridModel";
import type { MapZoom } from "./CommitteeMap";
import { coverageFor, zoomedToArea } from "./townTableModel";
import type { LeaderCoverage } from "./useLeaderCoverage";

/** 0 is empty and 4 is full, whatever the number of seats. */
export type SeatLevel = 0 | 1 | 2 | 3 | 4;
export const SEAT_LEVELS: readonly SeatLevel[] = [0, 1, 2, 3, 4];

/** These must stay apart in grayscale, for printing. Empty is also hatched with `EMPTY_STRIPE`. */
export const LEVEL_FILLS: Record<SeatLevel, string> = {
  0: "#f97316",
  1: "#fde68a",
  2: "#93c5fd",
  3: "#1d6fc4",
  4: "#172554",
};
export const EMPTY_STRIPE = "#7c2d12";
export const NOT_MATCHING_FILL = "#f8fafc";

export function seatLevel(rollup: EdRollup): SeatLevel {
  if (rollup.filled === 0) return 0;
  if (openSeats(rollup) === 0) return 4;
  const share = rollup.filled / rollup.totalSeats;
  return share < 0.5 ? 1 : share === 0.5 ? 2 : 3;
}

export function levelLabels(rollups: EdRollup[]): Record<SeatLevel, string> {
  const fourSeats = rollups.every((r) => r.totalSeats === 4);
  return {
    0: "Empty",
    1: fourSeats ? "1 filled" : "Under half filled",
    2: fourSeats ? "2 filled" : "Half filled",
    3: fourSeats ? "3 filled" : "Over half filled",
    4: "Full",
  };
}

export type EdShape = BoundaryOutline & { rollup: EdRollup };

export function ltedCode(r: { legDistrict: number; electionDistrict: number }) {
  return r.legDistrict * 1000 + r.electionDistrict;
}

/**
 * Pairs committees with their outlines. A committee whose code belongs to another town in the file
 * counts as missing: drawn, it would cover the ED that is really there.
 */
export function matchShapes(
  rollups: EdRollup[],
  file: BoundaryFile,
): { shapes: EdShape[]; missing: EdRollup[] } {
  const shapes: EdShape[] = [];
  const missing: EdRollup[] = [];
  for (const rollup of rollups) {
    const ed = file.eds[ltedCode(rollup)];
    if (ed?.town === rollup.cityTown) {
      shapes.push({ rollup, d: ed.d, b: ed.b, c: ed.c });
    } else {
      missing.push(rollup);
    }
  }
  return { shapes, missing };
}

/** Whether the map frames this committee. `outlinedEds`, when it has any, wins over the zoom. */
export function isInView(
  rollup: EdRollup,
  zoom: MapZoom,
  outlinedEds?: ReadonlySet<number>,
): boolean {
  if (outlinedEds?.size) return outlinedEds.has(ltedCode(rollup));
  return zoom.ld === null
    ? zoom.town === null || zoom.town === rollup.cityTown
    : zoomedToArea(zoom, rollup);
}

export function committeeName(r: EdRollup): string {
  return committeeLabelParts({
    ...r,
    cityTown: formatTownName(r.cityTown),
  }).join(" ");
}

/** Null for the whole county. */
export function zoomName({ town, ld }: MapZoom): string | null {
  const parts = [
    town === null ? null : formatTownName(town),
    legDistrictLabel(ld),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : null;
}

/** One step out: from one of a town's LDs to the town, and from anything else to the county. */
export function zoomedOut(zoom: MapZoom, rollups: EdRollup[]): MapZoom {
  const { town, ld } = zoom;
  const hasOtherLds = rollups.some(
    (r) => r.cityTown === town && r.legDistrict !== ld,
  );
  return ld !== null && hasOtherLds ? { town, ld: null } : { town: null, ld: null };
}

export type CoverageMarks = {
  total: number;
  hasLeader: number;
  noLeader: number;
  unknown: number;
  /** The rarer of the two, or null when there are none of one of them. */
  mark: "hasLeader" | "noLeader" | null;
  /** `areaKey`s of the areas to outline. */
  areas: ReadonlySet<string>;
};

/** Pass every committee: counting only those in view would flip what the outline means on a zoom. */
export function coverageMarks(
  rollups: EdRollup[],
  coverage: LeaderCoverage,
): CoverageMarks {
  const areas = new Map<string, CoverageArea>();
  for (const r of rollups) areas.set(areaKey(r.cityTown, r.legDistrict), r);
  const hasLeader = new Set<string>();
  const noLeader = new Set<string>();
  let unknown = 0;
  for (const [key, area] of areas) {
    const state = coverageFor(coverage, area)?.state;
    if (state === "hasLeader") hasLeader.add(key);
    else if (state === "noLeader") noLeader.add(key);
    else if (state === undefined) unknown += 1;
  }
  const mark =
    hasLeader.size === 0 || noLeader.size === 0
      ? null
      : hasLeader.size <= noLeader.size
        ? "hasLeader"
        : "noLeader";
  return {
    total: areas.size,
    hasLeader: hasLeader.size,
    noLeader: noLeader.size,
    unknown,
    mark,
    areas:
      mark === null ? new Set() : mark === "hasLeader" ? hasLeader : noLeader,
  };
}
