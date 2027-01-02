/** What the street map is told to draw. Kept apart from MapLibre, which needs WebGL and so can't run in tests. */
import type { Feature, FeatureCollection, MultiPolygon, Point } from "geojson";
import { hasLegDistrict } from "@voter-file-tool/shared-validators";

import { areaKey, ltedCode } from "~/lib/boundaries/boundaryFile";
import {
  LEVEL_FILLS,
  NOT_MATCHING_FILL,
  seatLevel,
  type EdShape,
} from "../mapModel";
import {
  labelPoint,
  toMultiPolygon,
  type LngLatFile,
  type LngLatOutline,
} from "./lngLatFile";

/** West, south, east, north, in degrees. */
export type Box = [number, number, number, number];

/** The rectangle the street file covers. */
export const STREETS_BOX: Box = [-78.0089, 42.9308, -77.3633, 43.3846];

/** The folder `NEXT_PUBLIC_STREETS_URL` names, with no slash at the end. */
export function streetsFolder(setting: string, origin: string): string {
  return new URL(setting, origin).href.replace(/\/+$/, "");
}

/** Millionths of a degree, wide of any place on Earth. */
const FAR = 1e9;

/** The box around the EDs, or null when the file has none of them. */
export function boxAround(codes: Iterable<number>, file: LngLatFile): Box | null {
  let [west, south, east, north] = [FAR, FAR, -FAR, -FAR];
  for (const code of codes) {
    // Holes and islands count too; they are inside or beside the outer ring.
    for (const ring of file.eds[code]?.p.flat() ?? []) {
      let [lng, lat] = [0, 0];
      for (let i = 0; i + 1 < ring.length; i += 2) {
        lng += ring[i] ?? 0;
        lat += ring[i + 1] ?? 0;
        west = Math.min(west, lng);
        east = Math.max(east, lng);
        south = Math.min(south, lat);
        north = Math.max(north, lat);
      }
    }
  }
  return west === FAR
    ? null
    : [west / 1e6, south / 1e6, east / 1e6, north / 1e6];
}

type EdFeatures = {
  /** `id` is the LTED code. */
  outlines: FeatureCollection<MultiPolygon>;
  numbers: FeatureCollection<Point, { name: string; room: number }>;
};

/** Outlines and numbers of the EDs drawn. One whose code the file lacks is left out. */
export function edFeatures(shapes: EdShape[], file: LngLatFile): EdFeatures {
  const ldsOf = new Map<string, Set<number>>();
  for (const { rollup: r } of shapes) {
    ldsOf.set(r.cityTown, (ldsOf.get(r.cityTown) ?? new Set()).add(r.legDistrict));
  }
  const outlines: EdFeatures["outlines"]["features"] = [];
  const numbers: EdFeatures["numbers"]["features"] = [];
  for (const { rollup: r } of shapes) {
    const id = ltedCode(r);
    const outline = file.eds[id];
    if (!outline) continue;
    outlines.push({
      type: "Feature",
      id,
      geometry: toMultiPolygon(outline),
      properties: {},
    });
    const severalLds = (ldsOf.get(r.cityTown)?.size ?? 0) > 1;
    numbers.push({
      type: "Feature",
      id,
      geometry: { type: "Point", coordinates: labelPoint(outline) },
      properties: {
        name:
          severalLds && hasLegDistrict(r)
            ? `${r.legDistrict}-${r.electionDistrict}`
            : String(r.electionDistrict),
        room: outline.c[2],
      },
    });
  }
  return {
    outlines: { type: "FeatureCollection", features: outlines },
    numbers: { type: "FeatureCollection", features: numbers },
  };
}

function named(outlines: [string, LngLatOutline | undefined][]) {
  const features = outlines.flatMap<Feature<MultiPolygon, { name: string }>>(
    ([name, outline]) =>
      outline
        ? [{ type: "Feature", geometry: toMultiPolygon(outline), properties: { name } }]
        : [],
  );
  return { type: "FeatureCollection" as const, features };
}

/** Borders of the towns that have a committee drawn. */
export function townFeatures(shapes: EdShape[], file: LngLatFile) {
  const towns = new Set(shapes.map((s) => s.rollup.cityTown));
  return named([...towns].map((town) => [town, file.towns[town]]));
}

/** Borders of the (town, LD) areas that have a committee drawn. `name` is the `areaKey`. */
export function areaFeatures(shapes: EdShape[], file: LngLatFile) {
  const areas = new Map(
    shapes.map(({ rollup: r }) => [areaKey(r.cityTown, r.legDistrict), r.cityTown]),
  );
  return named(
    [...areas].map(([key, town]) => [key, file.areas[key] ?? file.towns[town]]),
  );
}

export type EdLook = {
  fill: string;
  /** Whether the hatching for an empty committee goes over the fill. */
  hatched: boolean;
  /** Outside what the map frames. */
  faded: boolean;
};

/** Each ED's fill, by LTED code: the same choices as `EdSvg` makes. */
export function edLooks(
  shapes: EdShape[],
  matching: ReadonlySet<number>,
  frame: EdShape[],
): Map<number, EdLook> {
  const framed = new Set(frame.map((s) => s.rollup.committeeListId));
  return new Map(
    shapes.map(({ rollup: r }) => {
      const matches = matching.has(r.committeeListId);
      const level = seatLevel(r);
      return [
        ltedCode(r),
        {
          fill: matches ? LEVEL_FILLS[level] : NOT_MATCHING_FILL,
          hatched: matches && level === 0,
          faded: !framed.has(r.committeeListId),
        },
      ];
    }),
  );
}

/** Position on a Web Mercator square one unit wide. */
const mercatorX = (lng: number) => (lng + 180) / 360;
const mercatorY = (lat: number) =>
  0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
const latAt = (y: number) =>
  (Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) * 360) / Math.PI - 90;

/** MapLibre's world is this many pixels wide at zoom 0. */
const WORLD_PX = 512;

export const MAX_ZOOM = 18;

/**
 * Keeps the view on `box`. MapLibre's own `maxBounds` never shows anything outside its box, so in a
 * pane of another shape it can't show the whole box. This one can: along an axis where the box is
 * smaller than the pane it is centred, and along the other the view stops at its edge.
 * MapLibre skips its own `maxZoom` limit when it is given a constraint, so this applies that too.
 */
export function keepOnBox(
  box: Box,
  pane: { width: number; height: number },
  center: { lng: number; lat: number },
  zoom: number,
): { lng: number; lat: number; zoom: number } {
  if (pane.width <= 0 || pane.height <= 0) return { ...center, zoom: Math.min(zoom, MAX_ZOOM) };
  const [left, right] = [mercatorX(box[0]), mercatorX(box[2])];
  const [top, bottom] = [mercatorY(box[3]), mercatorY(box[1])];
  const wholeBox = Math.log2(
    Math.min(pane.width / (right - left), pane.height / (bottom - top)) / WORLD_PX,
  );
  const kept = Math.min(Math.max(zoom, wholeBox), MAX_ZOOM);
  const px = WORLD_PX * 2 ** kept;
  const along = (at: number, from: number, to: number, panePx: number) => {
    const half = panePx / px / 2;
    return to - from <= 2 * half
      ? (from + to) / 2
      : Math.min(Math.max(at, from + half), to - half);
  };
  return {
    lng: along(mercatorX(center.lng), left, right, pane.width) * 360 - 180,
    lat: latAt(along(mercatorY(center.lat), top, bottom, pane.height)),
    zoom: kept,
  };
}
