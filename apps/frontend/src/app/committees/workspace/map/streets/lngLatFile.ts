import type { MultiPolygon, Position } from "geojson";
import { z } from "zod";

import { fetchApi, parseApiResponse } from "~/lib/apiError";
import { boundaryFileUrl } from "~/lib/boundaries/boundaryFile";

/** Millionths of a degree. */
const units = z.number().int();

const outlineSchema = z.object({
  /**
   * Polygons, each with its outer ring first and then its holes. A ring is flat: a longitude and
   * latitude, then the step from each corner to the next.
   */
  p: z.array(z.array(z.array(units)).min(1)).min(1),
  /** Label point: longitude, latitude, and the metres to the nearest edge. */
  c: z.tuple([units, units, z.number()]),
});

const lngLatFileSchema = z.object({
  /** Keyed by LTED code. */
  eds: z.record(z.string(), outlineSchema),
  /** Keyed by town, spelled as in `CommitteeList.cityTown`. */
  towns: z.record(z.string(), outlineSchema),
  /** Keyed by `areaKey(town, legDistrict)`, only for towns with several LDs. The rest are their town. */
  areas: z.record(z.string(), outlineSchema),
});

export type LngLatOutline = z.infer<typeof outlineSchema>;
/** Built beside each boundary file by `scripts/buildBoundaryFile.py`. */
export type LngLatFile = z.infer<typeof lngLatFileSchema>;

/** `monroe.json` to `monroe.lnglat.json`. */
export function lngLatFileName(boundaryFile: string): string {
  return boundaryFile.replace(/(\.json)?$/, ".lnglat.json");
}

export async function loadLngLatFile(
  boundaryFile: string,
  signal: AbortSignal,
): Promise<LngLatFile> {
  const url = boundaryFileUrl(lngLatFileName(boundaryFile));
  const response = await fetchApi(url, { signal });
  return lngLatFileSchema.parse(await parseApiResponse(response));
}

const degrees = (n: number) => n / 1_000_000;

export function labelPoint({ c }: LngLatOutline): [number, number] {
  return [degrees(c[0]), degrees(c[1])];
}

function ringPositions(flat: number[]): Position[] {
  const positions: Position[] = [];
  let [lng, lat] = [0, 0];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    lng += flat[i] ?? 0;
    lat += flat[i + 1] ?? 0;
    positions.push([degrees(lng), degrees(lat)]);
  }
  return positions;
}

export function toMultiPolygon({ p }: LngLatOutline): MultiPolygon {
  return {
    type: "MultiPolygon",
    coordinates: p.map((polygon) => polygon.map(ringPositions)),
  };
}
