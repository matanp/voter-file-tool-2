import {
  committeeName,
  coverageMarks,
  isInView,
  LEVEL_FILLS,
  levelLabels,
  matchShapes,
  NOT_MATCHING_FILL,
  seatLevel,
  zoomedOut,
} from "~/app/committees/workspace/map/mapModel";
import { areaPlace } from "~/app/committees/workspace/map/townTableModel";
import type { LeaderCoverage } from "~/app/committees/workspace/map/useLeaderCoverage";
import { parseBoundaryFile } from "~/lib/boundaries/boundaryFile";
import type { LeaderCoverageState } from "~/lib/committees/leaderCoverage";
import type { EdRollup } from "~/lib/validations/committee";
import small from "~/__tests__/fixtures/boundaries/small.json";

function rollup(
  cityTown: string,
  legDistrict: number,
  electionDistrict: number,
  filled = 0,
  totalSeats = 4,
): EdRollup {
  return {
    committeeListId: legDistrict * 1000 + electionDistrict,
    cityTown,
    legDistrict,
    electionDistrict,
    filled,
    totalSeats,
    unassignedCount: 0,
    pendingCount: 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
  };
}

function ready(states: Record<string, LeaderCoverageState>): LeaderCoverage {
  return {
    status: "ready",
    areas: new Map(
      Object.entries(states).map(([key, state]) => {
        const [cityTown = "", ld] = key.split("|");
        return [
          key,
          { cityTown, legDistrict: Number(ld), state, leaders: [], hasOpenInvite: false },
        ];
      }),
    ),
  };
}

/** Perceived lightness, 0 to 100 (CIE L*): what is left of a color in grayscale. */
function lightness(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 116 * Math.cbrt(0.2126 * r + 0.7152 * g + 0.0722 * b) - 16;
}

describe("shades", () => {
  it("are distinct in grayscale, and darken as seats fill", () => {
    const filled = [1, 2, 3, 4].map((l) => lightness(LEVEL_FILLS[l as 1 | 2 | 3 | 4]));
    expect(filled).toEqual([...filled].sort((a, b) => b - a));
    const all = [...Object.values(LEVEL_FILLS), NOT_MATCHING_FILL]
      .map(lightness)
      .sort((a, b) => a - b);
    const gaps = all.slice(1).map((l, i) => l - (all[i] ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThan(5);
  });

  it.each([
    [0, 4, 0],
    [1, 4, 1],
    [2, 4, 2],
    [3, 4, 3],
    [4, 4, 4],
    [5, 4, 4],
    [1, 6, 1],
    [3, 6, 2],
    [5, 6, 3],
  ])("puts %i of %i seats at level %i", (filled, total, level) => {
    expect(seatLevel(rollup("GREECE", 50, 1, filled, total))).toBe(level);
  });

  it("don't promise a number of seats when committees differ in size", () => {
    expect(levelLabels([rollup("GREECE", 50, 1)])[1]).toBe("1 filled");
    expect(
      levelLabels([rollup("GREECE", 50, 1), rollup("GREECE", 50, 2, 0, 6)])[1],
    ).toBe("Under half filled");
  });
});

it("doesn't draw a committee over another town's ED", () => {
  const { shapes, missing } = matchShapes(
    [rollup("ROCHESTER", 1, 1), rollup("GREECE", 1, 2), rollup("GREECE", 50, 99)],
    parseBoundaryFile(small),
  );
  expect(shapes.map((s) => s.rollup.committeeListId)).toEqual([1001]);
  expect(missing.map((r) => r.committeeListId)).toEqual([1002, 50099]);
});

describe("isInView", () => {
  const greece = rollup("GREECE", 50, 1);
  it.each([
    ["the county", { town: null, ld: null }, undefined, true],
    ["its town", { town: "GREECE", ld: null }, undefined, true],
    ["its LD, with no town", { town: null, ld: 50 }, undefined, true],
    ["another town", { town: "ROCHESTER", ld: null }, undefined, false],
    ["its town but another LD", { town: "GREECE", ld: 51 }, undefined, false],
    ["outlined EDs, over the zoom", { town: "ROCHESTER", ld: null }, new Set([50001]), true],
    ["outlined EDs without it", { town: "GREECE", ld: null }, new Set([1001]), false],
    ["no outlined EDs", { town: "GREECE", ld: null }, new Set<number>(), true],
  ])("%s", (_case, zoom, outlined, expected) => {
    expect(isInView(greece, zoom, outlined)).toBe(expected);
  });
});

it("zooms out from an LD to its town only when the town has other LDs", () => {
  const all = [rollup("ROCHESTER", 1, 1), rollup("ROCHESTER", 2, 1), rollup("GREECE", 50, 1)];
  const county = { town: null, ld: null };
  expect(zoomedOut({ town: "ROCHESTER", ld: 1 }, all)).toEqual({ town: "ROCHESTER", ld: null });
  expect(zoomedOut({ town: "GREECE", ld: 50 }, all)).toEqual(county);
  expect(zoomedOut({ town: null, ld: 1 }, all)).toEqual(county);
  expect(zoomedOut({ town: "ROCHESTER", ld: null }, all)).toEqual(county);
});

describe("coverageMarks", () => {
  const all = [
    rollup("ROCHESTER", 1, 1),
    rollup("ROCHESTER", 1, 2),
    rollup("ROCHESTER", 2, 1),
    rollup("GREECE", 50, 1),
    rollup("PERINTON", 58, 1),
  ];
  it("marks the rarer, and counts invited areas as neither", () => {
    const marks = coverageMarks(
      all,
      ready({
        "ROCHESTER|1": "noLeader",
        "ROCHESTER|2": "noLeader",
        "GREECE|50": "hasLeader",
        "PERINTON|58": "leaderInvited",
      }),
    );
    expect(marks).toMatchObject({ total: 4, hasLeader: 1, noLeader: 2, unknown: 0, mark: "hasLeader" });
    expect([...marks.areas]).toEqual(["GREECE|50"]);
  });

  it("marks areas with no Leader once those are the rarer", () => {
    const marks = coverageMarks(
      all,
      ready({
        "ROCHESTER|1": "hasLeader",
        "ROCHESTER|2": "noLeader",
        "GREECE|50": "hasLeader",
        "PERINTON|58": "leaderInvited",
      }),
    );
    expect(marks.mark).toBe("noLeader");
    expect([...marks.areas]).toEqual(["ROCHESTER|2"]);
  });

  it("marks nothing when coverage isn't known", () => {
    expect(coverageMarks(all, { status: "error" })).toMatchObject({ mark: null, unknown: 4 });
  });
});

describe("names on the map", () => {
  it("leave out the LD in a town without districts", () => {
    expect(committeeName(rollup("GREECE", 5, 7))).toBe("Greece LD 5 ED 7");
    expect(committeeName(rollup("GREECE", -1, 7))).toBe("Greece ED 7");
    expect(areaPlace({ cityTown: "GREECE", legDistrict: 5 })).toBe("Greece LD 5");
    expect(areaPlace({ cityTown: "GREECE", legDistrict: -1 })).toBe("Greece");
  });
});

it("draws the ED of a town with no LDs", () => {
  const file = parseBoundaryFile({
    ...small,
    eds: { ...small.eds, "3": { ...small.eds["1001"], town: "WHEATLAND" } },
    towns: { ...small.towns, WHEATLAND: small.towns.ROCHESTER },
    areas: { ...small.areas, "WHEATLAND|0": small.areas["ROCHESTER|1"] },
  });
  const { shapes, missing } = matchShapes([rollup("WHEATLAND", -1, 3)], file);
  expect(shapes).toHaveLength(1);
  expect(missing).toEqual([]);
});
