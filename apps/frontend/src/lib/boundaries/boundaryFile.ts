import { hasLegDistrict } from "@voter-file-tool/shared-validators";
import { z } from "zod";
import { fetchApi, parseApiResponse } from "~/lib/apiError";

const RING = String.raw`M-?\d+ -?\d+(?:l-?\d+ -?\d+)+z`;

/**
 * Positions are whole metres right of and down from the file's `origin`, so they can be used as SVG
 * coordinates as they are.
 */
const outlineSchema = z.object({
  /** SVG path data. Holes are extra rings, so fill it with `fill-rule="evenodd"`. */
  d: z.string().regex(new RegExp(`^(?:${RING})+$`)),
  /** Bounding box: left, top, right, bottom. */
  b: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  /** Label point: x, y, and the distance to the nearest edge. */
  c: z.tuple([z.number(), z.number(), z.number()]),
});

const boundaryFileSchema = z
  .object({
    /** The shapefile zip this was built from. */
    source: z.object({ url: z.string().url(), sha256: z.string() }),
    /** Coordinate system of `origin`. Its units are metres. */
    crs: z.literal("EPSG:26918"),
    /** Easting and northing of position (0, 0). Northing goes up while positions go down. */
    origin: z.tuple([z.number(), z.number()]),
    /** Keyed by `ltedCode`. */
    eds: z.record(
      z.string().regex(/^[1-9]\d*$/),
      outlineSchema.extend({ town: z.string().min(1) }),
    ),
    /** Keyed by town, spelled as in `CommitteeList.cityTown`. */
    towns: z.record(z.string(), outlineSchema),
    /** Keyed by `areaKey(town, legDistrict)`. */
    areas: z.record(z.string(), outlineSchema),
    /**
     * LTED codes of EDs that share at least 30 m of border. Each pair is listed once, lower code
     * first.
     */
    neighbors: z.array(z.tuple([z.number(), z.number()])),
  })
  .superRefine((file, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });

    const towns = new Set<string>();
    const areas = new Set<string>();
    for (const [code, { town }] of Object.entries(file.eds)) {
      towns.add(town);
      areas.add(areaKey(town, Math.floor(Number(code) / 1000)));
    }
    if (towns.size === 0) fail("There are no EDs");
    if (!sameKeys(towns, file.towns)) fail("Town outlines don't match the EDs");
    if (!sameKeys(areas, file.areas)) fail("Area outlines don't match the EDs");

    const seen = new Set<string>();
    for (const [a, b] of file.neighbors) {
      const pair = `${a}-${b}`;
      if (a >= b) fail(`Neighbors ${pair} are out of order`);
      if (!file.eds[a] || !file.eds[b]) fail(`Neighbors ${pair} aren't both EDs`);
      if (seen.has(pair)) fail(`Neighbors ${pair} are listed twice`);
      seen.add(pair);
    }
  });

export type BoundaryOutline = z.infer<typeof outlineSchema>;
/** Built by `scripts/buildBoundaryFile.py`. */
export type BoundaryFile = z.infer<typeof boundaryFileSchema>;

/** Boundary files number "no district" 0, as in ward 000. The database stores it as -1. */
function boundaryDistrict(legDistrict: number): number {
  return hasLegDistrict({ legDistrict }) ? legDistrict : 0;
}

/** Key of an ED in `BoundaryFile.eds`: 17003 for LD 17 ED 3, or 3 for ED 3 of a town with no LDs. */
export function ltedCode(committee: {
  legDistrict: number;
  electionDistrict: number;
}): number {
  return (
    boundaryDistrict(committee.legDistrict) * 1000 + committee.electionDistrict
  );
}

/** Key of a (town, LD) pair in `BoundaryFile.areas`. */
export function areaKey(town: string, legDistrict: number): string {
  return `${town}|${boundaryDistrict(legDistrict)}`;
}

function sameKeys(expected: Set<string>, record: Record<string, unknown>) {
  const keys = Object.keys(record);
  return keys.length === expected.size && keys.every((key) => expected.has(key));
}

/** Checks parsed JSON. Throws an Error that says what is wrong with it. */
export function parseBoundaryFile(raw: unknown): BoundaryFile {
  const result = boundaryFileSchema.safeParse(raw);
  if (result.success) return result.data;
  const problems = result.error.issues
    .slice(0, 3)
    .map(({ path, message }) =>
      path.length > 0 ? `${path.join(".")}: ${message}` : message,
    );
  throw new Error(`Not a valid boundary file. ${problems.join("; ")}`);
}

/** Where the browser gets the file named by `CommitteeTerm.boundaryFile`. */
export function boundaryFileUrl(fileName: string): string {
  return `/boundaries/${encodeURIComponent(fileName)}`;
}

/**
 * Loads the file named by `CommitteeTerm.boundaryFile` in the browser. Rejects if it is missing,
 * can't be reached, or isn't a valid boundary file.
 */
export async function loadBoundaryFile(
  fileName: string,
  signal?: AbortSignal,
): Promise<BoundaryFile> {
  const response = await fetchApi(boundaryFileUrl(fileName), { signal });
  return parseBoundaryFile(await parseApiResponse(response));
}
