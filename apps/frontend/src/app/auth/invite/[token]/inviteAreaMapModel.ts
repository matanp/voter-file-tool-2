import {
  areaKey,
  type BoundaryFile,
  type BoundaryOutline,
} from "~/lib/boundaries/boundaryFile";
import type { SerializedInviteJurisdiction } from "~/lib/invites/display";

export type Area = Pick<
  SerializedInviteJurisdiction,
  "id" | "cityTown" | "legDistrict"
>;
export type AreaOutline = { area: Area; outline: BoundaryOutline };

/** The map shows at least this many metres, so a small area has towns around it to recognize. */
const MIN_SPAN = 15_000;
const ROOM_AROUND = 1.5;
/** In pixels, from an area's label point to its nearest edge. Thinner areas get a ring. */
const RING_BELOW = 5;
/** Sizes on screen, in pixels. */
const RING_GAP = 8;
const HALF_LETTER = 3.5;
const LINE = 14;
const NAME_GAP = 6;
const EDGE_GAP = 4;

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

export type Ring = { id: string; x: number; y: number; r: number };
/** `x` and `y` are the middle of the name; `halfWidth` is an estimate. */
export type TownName = {
  town: string;
  x: number;
  y: number;
  halfWidth: number;
};

export type InviteMapLayout = {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Map metres per screen pixel, so text and rings keep a fixed size on screen. */
  unit: number;
  rings: Ring[];
  names: TownName[];
};

/** `size` is in screen pixels and everything returned is in map metres. `outlines` must not be empty. */
export function layOutInviteMap(
  file: BoundaryFile,
  outlines: AreaOutline[],
  size: { width: number; height: number },
): InviteMapLayout {
  const boxes = outlines.map(({ outline }) => outline.b);
  const left = Math.min(...boxes.map((b) => b[0]));
  const top = Math.min(...boxes.map((b) => b[1]));
  const right = Math.max(...boxes.map((b) => b[2]));
  const bottom = Math.max(...boxes.map((b) => b[3]));
  const [centerX, centerY] = [(left + right) / 2, (top + bottom) / 2];
  const unit = Math.max(
    ((right - left) * ROOM_AROUND) / size.width,
    ((bottom - top) * ROOM_AROUND) / size.height,
    MIN_SPAN / Math.min(size.width, size.height),
  );
  const [width, height] = [size.width * unit, size.height * unit];

  const rings = outlines
    .filter(({ outline }) => outline.c[2] / unit < RING_BELOW)
    .map(({ area, outline: { b } }) => ({
      id: area.id,
      x: (b[0] + b[2]) / 2,
      y: (b[1] + b[3]) / 2,
      r: Math.hypot(b[2] - b[0], b[3] - b[1]) / 2 + RING_GAP * unit,
    }));

  const halfWidthOf = (town: string) => town.length * HALF_LETTER * unit;
  const reach = (halfWidth: number) => ({
    x: width / 2 - halfWidth - EDGE_GAP * unit,
    y: height / 2 - (LINE / 2) * unit,
  });
  const isInView = (x: number, y: number, halfWidth: number) =>
    Math.abs(x - centerX) <= reach(halfWidth).x &&
    Math.abs(y - centerY) <= reach(halfWidth).y;
  const names: TownName[] = [];
  const isFree = (x: number, y: number, halfWidth: number) =>
    names.every(
      (n) =>
        Math.abs(n.x - x) >= n.halfWidth + halfWidth + NAME_GAP * unit ||
        Math.abs(n.y - y) >= LINE * unit,
    ) &&
    rings.every(
      (ring) =>
        Math.hypot(
          Math.max(Math.abs(ring.x - x) - halfWidth, 0),
          Math.max(Math.abs(ring.y - y) - (LINE / 2) * unit, 0),
        ) >= ring.r,
    );

  // The person's own towns come first, and move off rings and each other. A neighbor's name only
  // goes where it fits.
  const ownTowns = new Set(outlines.map(({ area }) => area.cityTown));
  for (const town of ownTowns) {
    const halfWidth = halfWidthOf(town);
    const area = outlines.find((o) => o.area.cityTown === town)!;
    const ring = rings.find((r) => r.id === area.area.id);
    const townPoint = file.towns[town]?.c;
    const [x, y] =
      townPoint && isInView(townPoint[0], townPoint[1], halfWidth)
        ? townPoint
        : ring
          ? [ring.x, ring.y + ring.r + LINE * unit]
          : area.outline.c;
    const max = reach(halfWidth);
    const clampedX = clamp(x, centerX - max.x, centerX + max.x);
    const spot = [0, 1, -1, 2, -2]
      .map((lines) =>
        clamp(y + lines * LINE * unit, centerY - max.y, centerY + max.y),
      )
      .find((candidate) => isFree(clampedX, candidate, halfWidth));
    if (spot !== undefined) names.push({ town, x: clampedX, y: spot, halfWidth });
  }
  for (const [town, { b, c }] of Object.entries(file.towns)) {
    const halfWidth = halfWidthOf(town);
    if (
      !ownTowns.has(town) &&
      b[2] - b[0] > halfWidth * 2 &&
      isInView(c[0], c[1], halfWidth) &&
      isFree(c[0], c[1], halfWidth)
    ) {
      names.push({ town, x: c[0], y: c[1], halfWidth });
    }
  }

  return {
    left: centerX - width / 2,
    top: centerY - height / 2,
    width,
    height,
    unit,
    rings,
    names,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
