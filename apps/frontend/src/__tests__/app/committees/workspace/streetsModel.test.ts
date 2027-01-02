/** What the street map is told to draw, from the same committees as the SVG map. */
import type { EdRollup } from "~/lib/validations/committee";
import {
  LEVEL_FILLS,
  matchShapes,
  NOT_MATCHING_FILL,
} from "~/app/committees/workspace/map/mapModel";
import {
  lngLatFileName,
  loadLngLatFile,
  toMultiPolygon,
  type LngLatFile,
} from "~/app/committees/workspace/map/streets/lngLatFile";
import {
  areaFeatures,
  boxAround,
  edFeatures,
  edLooks,
  keepOnBox,
  MAX_ZOOM,
  STREETS_BOX,
  streetsFolder,
  townFeatures,
} from "~/app/committees/workspace/map/streets/streetsModel";
import { parseBoundaryFile } from "~/lib/boundaries/boundaryFile";
import small from "~/__tests__/fixtures/boundaries/small.json";
import published from "../../../../../public/boundaries/monroe-2024-01-31.json";
import publishedLngLat from "../../../../../public/boundaries/monroe-2024-01-31.lnglat.json";
import { fetchJsonResponse, installFetchMock } from "../../../utils/mocks";

function rollup(cityTown: string, id: number, filled: number): EdRollup {
  return {
    committeeListId: id + 900_000,
    cityTown,
    legDistrict: Math.floor(id / 1000),
    electionDistrict: id % 1000,
    filled,
    totalSeats: 4,
    unassignedCount: 0,
    pendingCount: 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
  };
}

/** A 0.01-degree square whose south-west corner is at (lng, lat), in hundredths of a degree. */
const square = (lng: number, lat: number) => ({
  p: [[[lng * 10_000, lat * 10_000, 10_000, 0, 0, 10_000, -10_000, 0, 0, -10_000]]],
  c: [lng * 10_000 + 5_000, lat * 10_000 + 5_000, 400] as [number, number, number],
});
const FILE: LngLatFile = {
  eds: {
    1001: square(-7760, 4315),
    2001: square(-7761, 4315),
    50001: square(-7770, 4320),
    50002: square(-7769, 4320),
    50003: square(-7768, 4320),
  },
  towns: { ROCHESTER: square(-7760, 4315), GREECE: square(-7770, 4320) },
  areas: {
    "ROCHESTER|1": square(-7760, 4315),
    "ROCHESTER|2": square(-7761, 4315),
  },
};
const ROLLUPS = [
  rollup("GREECE", 50001, 0),
  rollup("GREECE", 50002, 1),
  rollup("GREECE", 50003, 4),
  rollup("ROCHESTER", 1001, 0),
  rollup("ROCHESTER", 2001, 2),
];
const { shapes } = matchShapes(ROLLUPS, parseBoundaryFile(small));
const everyId = new Set(ROLLUPS.map((r) => r.committeeListId));
const inGreece = shapes.filter((s) => s.rollup.cityTown === "GREECE");

describe("the outline file", () => {
  it("is named after the term's boundary file", () => {
    expect(lngLatFileName("monroe-2024-01-31.json")).toBe("monroe-2024-01-31.lnglat.json");
  });

  it("turns steps into positions, keeping holes and separate parts apart", () => {
    const shape = toMultiPolygon({
      p: [
        [
          [-77_600_000, 43_100_000, 9, 0, 0, 9, -9, -9],
          [-77_599_999, 43_100_001, 1, 0, 0, 1, -1, -1],
        ],
        [[-77_500_000, 43_200_000, 9, 0, 0, 9, -9, -9]],
      ],
      c: [0, 0, 1],
    });
    expect(shape.coordinates.map((polygon) => polygon.length)).toEqual([2, 1]);
    expect(shape.coordinates[0]?.[0]).toEqual([
      [-77.6, 43.1], [-77.599991, 43.1], [-77.599991, 43.100009], [-77.6, 43.1],
    ]);
  });

  it("is refused when it isn't one", async () => {
    installFetchMock(async () => fetchJsonResponse({ eds: { 1001: { p: [], c: [] } } }));
    await expect(loadLngLatFile("a.json", new AbortController().signal)).rejects.toThrow();
  });

  it("covers every ED, town and area of the published boundary file, inside the streets' box", async () => {
    installFetchMock(async () => fetchJsonResponse(publishedLngLat));
    const file = await loadLngLatFile("a.json", new AbortController().signal);
    expect(Object.keys(file.eds)).toEqual(Object.keys(published.eds));
    expect(Object.keys(file.towns)).toEqual(Object.keys(published.towns));
    // A town with one LD has no area of its own: its town outline stands in.
    const areas = Object.keys(published.areas);
    const townOf = (area: string) => area.split("|")[0];
    const sharesItsTown = (area: string) =>
      areas.some((other) => other !== area && townOf(other) === townOf(area));
    expect(Object.keys(file.areas).sort()).toEqual(areas.filter(sharesItsTown).sort());
    const [west, south, east, north] = boxAround(Object.keys(file.eds).map(Number), file) ?? [];
    expect(west).toBeGreaterThanOrEqual(STREETS_BOX[0]);
    expect(south).toBeGreaterThanOrEqual(STREETS_BOX[1]);
    expect(east).toBeLessThanOrEqual(STREETS_BOX[2]);
    expect(north).toBeLessThanOrEqual(STREETS_BOX[3]);
  });
});

describe("what is drawn", () => {
  it("gives each ED the fill, hatching and fading of the SVG map", () => {
    const matching = new Set([...everyId].filter((id) => id !== 950_003));
    const looks = edLooks(shapes, matching, inGreece);
    expect(Object.fromEntries(looks)).toEqual({
      50001: { fill: LEVEL_FILLS[0], hatched: true, faded: false },
      50002: { fill: LEVEL_FILLS[1], hatched: false, faded: false },
      50003: { fill: NOT_MATCHING_FILL, hatched: false, faded: false },
      1001: { fill: LEVEL_FILLS[0], hatched: true, faded: true },
      2001: { fill: LEVEL_FILLS[2], hatched: false, faded: true },
    });
  });

  it("doesn't hatch an empty committee that the filters exclude", () => {
    expect(edLooks(shapes, new Set(), shapes).get(50001)).toEqual({
      fill: NOT_MATCHING_FILL,
      hatched: false,
      faded: false,
    });
  });

  it("names EDs with their LD only in towns that have several", () => {
    const { outlines, numbers } = edFeatures(shapes, FILE);
    expect(outlines.features.map((f) => f.id)).toEqual([50001, 50002, 50003, 1001, 2001]);
    expect(numbers.features.map((f) => f.properties.name)).toEqual(["1", "2", "3", "1-1", "2-1"]);
    expect(numbers.features[0]?.geometry.coordinates).toEqual([-77.695, 43.205]);
  });

  it("names an ED without an LD by its number alone, in a town that also has LDs", () => {
    const inRochester = shapes.filter((s) => s.rollup.cityTown === "ROCHESTER");
    const noLd = inRochester.slice(0, 1).map((s) => ({
      ...s,
      rollup: { ...rollup("ROCHESTER", 3, 0), legDistrict: -1 },
    }));
    const { numbers } = edFeatures([...inRochester, ...noLd], {
      ...FILE,
      eds: { ...FILE.eds, 3: square(-7762, 4315) },
    });
    expect(numbers.features.map((f) => [f.id, f.properties.name])).toEqual([
      [1001, "1-1"],
      [2001, "2-1"],
      [3, "3"],
    ]);
  });

  it("leaves out an ED that the outline file lacks", () => {
    const { outlines } = edFeatures(shapes, { ...FILE, eds: { 1001: square(-7760, 4315) } });
    expect(outlines.features.map((f) => f.id)).toEqual([1001]);
  });

  it("draws only the towns and areas with a committee, an only LD as its town", () => {
    const names = (c: { features: { properties: { name: string } }[] }) =>
      c.features.map((f) => f.properties.name);
    expect(names(townFeatures(inGreece, FILE))).toEqual(["GREECE"]);
    expect(names(areaFeatures(shapes, FILE))).toEqual(["GREECE|50", "ROCHESTER|1", "ROCHESTER|2"]);
    expect(areaFeatures(inGreece, FILE).features[0]?.geometry).toEqual(
      townFeatures(inGreece, FILE).features[0]?.geometry,
    );
  });
});

describe("where the view can go", () => {
  it("frames the EDs it is given", () => {
    expect(boxAround([50001, 50003], FILE)).toEqual([-77.7, 43.2, -77.67, 43.21]);
    expect(boxAround([99999], FILE)).toBeNull();
  });

  const wide = { width: 900, height: 500 };
  const middle = { lng: -77.6861, lat: 43.158 };

  it("zooms out to the whole box and no further, centred where the pane is wider", () => {
    const far = keepOnBox(STREETS_BOX, wide, { lng: -70, lat: 45 }, 2);
    expect(far.lng).toBeCloseTo(middle.lng, 3);
    expect(far.lat).toBeCloseTo(middle.lat, 2);
    expect(keepOnBox(STREETS_BOX, wide, middle, 0).zoom).toBe(far.zoom);
    expect(far.zoom).toBeGreaterThan(9);
  });

  it("stops zooming in at the limit, also while the pane has no size", () => {
    expect(keepOnBox(STREETS_BOX, wide, middle, 25).zoom).toBe(MAX_ZOOM);
    expect(keepOnBox(STREETS_BOX, { width: 0, height: 0 }, middle, 25).zoom).toBe(MAX_ZOOM);
  });

  it("stops at the box's edges when zoomed in, and leaves a view inside alone", () => {
    const inside = keepOnBox(STREETS_BOX, wide, { lng: -77.6, lat: 43.2 }, 13);
    expect(inside.lng).toBeCloseTo(-77.6, 9);
    expect(inside.lat).toBeCloseTo(43.2, 9);
    expect(inside.zoom).toBe(13);
    const west = keepOnBox(STREETS_BOX, wide, { lng: -79, lat: 43.2 }, 13);
    const halfPane = (wide.width / 2 / (512 * 2 ** 13)) * 360;
    expect(west.lng).toBeCloseTo(STREETS_BOX[0] + halfPane, 6);
  });
});

it.each([
  ["/streets", "https://app.test/streets"],
  ["/streets/", "https://app.test/streets"],
  ["https://streets.test", "https://streets.test"],
  ["https://streets.test/", "https://streets.test"],
  ["https://streets.test/2026-12-30/", "https://streets.test/2026-12-30"],
])("finds the street files at %s", (setting, folder) => {
  expect(streetsFolder(setting, "https://app.test")).toBe(folder);
});
