import { z } from "zod";

const addressPointsSchema = z.object({
  crs: z.literal("EPSG:26918"),
  /** House number, street, ZIP, easting, northing. */
  points: z
    .array(
      z.tuple([z.number(), z.string(), z.string(), z.number(), z.number()]),
    )
    .min(1),
});

/** The state's address points. Built by `scripts/buildAddressPoints.py`. */
export type AddressPoints = z.infer<typeof addressPointsSchema>;

/** Easting and northing in EPSG:26918, in metres. */
export type Position = readonly [number, number];

/** How far apart same-named addresses in different ZIPs can be and still count as one place. */
const SAME_PLACE_METRES = 250;

// One spelling for each word that the voter file and the state write differently.
const WORDS = new Map(
  Object.entries({
    ALLEY: "ALY",
    AVENUE: "AVE",
    BEND: "BND",
    BOULEVARD: "BLVD",
    CENTER: "CTR",
    CIRCLE: "CIR",
    COMMONS: "CMNS",
    COURT: "CT",
    COVE: "CV",
    CRESCENT: "CRES",
    CROSSING: "XING",
    DRIVE: "DR",
    EAST: "E",
    ESTATES: "ESTS",
    EXTENSION: "EXT",
    GARDENS: "GDNS",
    GLEN: "GLN",
    GREEN: "GRN",
    GROVE: "GRV",
    HEIGHTS: "HTS",
    HIGHWAY: "HWY",
    HILL: "HL",
    HOLLOW: "HOLW",
    KNOLL: "KNL",
    LANDING: "LNDG",
    LANE: "LN",
    MANOR: "MNR",
    MEADOW: "MDW",
    MEADOWS: "MDWS",
    MOUNT: "MT",
    NORTH: "N",
    NORTHEAST: "NE",
    NORTHWEST: "NW",
    PARKWAY: "PKWY",
    PK: "PARK",
    PLACE: "PL",
    POINT: "PT",
    RIDGE: "RDG",
    ROAD: "RD",
    ROUTE: "RT",
    RTE: "RT",
    SAINT: "ST",
    SOUTH: "S",
    SOUTHEAST: "SE",
    SOUTHWEST: "SW",
    SQUARE: "SQ",
    STREET: "ST",
    TERRACE: "TER",
    TRAIL: "TRL",
    VALLEY: "VLY",
    VIEW: "VW",
    VILLAGE: "VLG",
    WDS: "WOODS",
    WEST: "W",
    WOOD: "WOODS",
  }),
);

function streetKey(street: string): string {
  return street
    .toUpperCase()
    .replace(/-/g, " ")
    .replace(/[^A-Z0-9\s]/g, "")
    .trim()
    .split(/\s+/)
    .map((word) => WORDS.get(word) ?? word)
    .join(" ");
}

/** Checks parsed JSON. The error never quotes the file. */
export function parseAddressPoints(raw: unknown): AddressPoints {
  const result = addressPointsSchema.safeParse(raw);
  if (result.success) return result.data;
  throw new Error(
    "Not a valid address points file. Rebuild it with scripts/buildAddressPoints.py",
  );
}

/**
 * Finds an address by house number, street and ZIP. When the ZIP doesn't match, it uses the number
 * and street alone if every such address is in one place. Null means it can't be placed.
 */
export function addressFinder({ points }: AddressPoints) {
  const byZip = new Map<string, Position>();
  const byStreet = new Map<string, Position[]>();
  for (const [number, street, zip, x, y] of points) {
    const key = `${number}|${streetKey(street)}`;
    const position = [x, y] as const;
    const zipKey = `${key}|${zip}`;
    if (!byZip.has(zipKey)) byZip.set(zipKey, position);
    const same = byStreet.get(key);
    if (same) same.push(position);
    else byStreet.set(key, [position]);
  }

  return (
    number: number,
    street: string,
    zip: string | null,
  ): Position | null => {
    const key = `${number}|${streetKey(street)}`;
    const exact = byZip.get(`${key}|${zip ?? ""}`);
    if (exact) return exact;
    const candidates = byStreet.get(key);
    if (!candidates) return null;
    const spread = (axis: 0 | 1) => {
      const values = candidates.map((position) => position[axis]);
      return Math.max(...values) - Math.min(...values);
    };
    return spread(0) < SAME_PLACE_METRES && spread(1) < SAME_PLACE_METRES
      ? candidates[0]!
      : null;
  };
}
