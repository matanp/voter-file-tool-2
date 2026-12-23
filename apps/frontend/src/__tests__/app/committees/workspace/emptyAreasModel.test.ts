import {
  coverageSummary,
  emptyAreaWith,
  findEmptyAreas,
  groupByDistrict,
} from "~/app/committees/workspace/map/emptyAreasModel";
import type { LeaderCoverage } from "~/app/committees/workspace/map/useLeaderCoverage";
import { areaKey, type BoundaryFile } from "~/lib/boundaries/boundaryFile";
import type { LeaderCoverageState } from "~/lib/committees/leaderCoverage";
import type { EdRollup } from "~/lib/validations/committee";

function rollup(
  cityTown: string,
  legDistrict: number,
  electionDistrict: number,
  filled = 0,
): EdRollup {
  return {
    committeeListId: legDistrict * 1000 + electionDistrict,
    cityTown,
    legDistrict,
    electionDistrict,
    filled,
    totalSeats: 4,
    unassignedCount: 0,
    pendingCount: 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
  };
}

const TOWNS = new Map([[1, "GREECE"], [2, "CHILI"], [3, "PARMA"], [4, "RIGA"]]);
const outline: Omit<BoundaryFile["eds"][string], "town"> = {
  d: "",
  b: [0, 0, 0, 0],
  c: [0, 0, 0],
};
const boundaries = (codes: number[], neighbors: [number, number][]) => ({
  eds: Object.fromEntries(codes.map((code) => [
      code,
      { ...outline, town: TOWNS.get(Math.floor(code / 1000)) ?? "" },
    ])),
  neighbors,
});
const codes = (rollups: EdRollup[]) => rollups.map((r) => r.committeeListId);

const ROLLUPS = [
  rollup("CHILI", 2, 1),
  rollup("GREECE", 1, 1),
  rollup("GREECE", 1, 2),
  rollup("GREECE", 1, 3, 1),
  rollup("GREECE", 1, 4),
  rollup("PARMA", 3, 1),
  rollup("PARMA", 3, 2),
  rollup("RIGA", 4, 1),
  rollup("RIGA", 4, 2),
];
const FILE = boundaries(
  [1001, 1002, 1003, 1004, 2001, 3001, 3002, 4001],
  [
    [1001, 1002],
    [1002, 2001],
    [1002, 1003],
    [1003, 1004],
    [3001, 3002],
  ],
);

describe("findEmptyAreas", () => {
  it("puts every empty committee in one group, largest area first", () => {
    const { connected, alone, unplaced } = findEmptyAreas(ROLLUPS, FILE);
    expect(connected.map((area) => codes(area.committees))).toEqual([
      [2001, 1001, 1002],
      [3001, 3002],
    ]);
    expect(connected[0]?.towns).toEqual([
      { cityTown: "GREECE", count: 2 },
      { cityTown: "CHILI", count: 1 },
    ]);
    // Greece ED 4 borders only ED 3, which has a seat filled.
    expect(codes(alone)).toEqual([1004, 4001]);
    expect(codes(unplaced)).toEqual([4002]);
  });

  it("joins two areas when the committee between them empties", () => {
    const emptied = ROLLUPS.map((r) => ({ ...r, filled: 0 }));
    const areas = findEmptyAreas(emptied, FILE);
    expect(areas.connected[0]?.committees).toHaveLength(5);
    expect(codes(areas.alone)).toEqual([4001]);
  });

  it.each([
    ["before", (r: EdRollup) => [r, ...ROLLUPS]],
    ["after", (r: EdRollup) => [...ROLLUPS, r]],
  ])("keeps a committee whose code another town has the shape for, listed %s it", (_when, add) => {
    const wrongTown = rollup("CHILI", 1, 1);
    const { connected, unplaced } = findEmptyAreas(add(wrongTown), FILE);
    expect(unplaced).toContain(wrongTown);
    expect(connected[0]?.committees).toHaveLength(3);
    expect(connected[0]?.committees).not.toContain(wrongTown);
  });

  it("finds the area an ED is in, but not for an ED alone, filled or unknown", () => {
    const areas = findEmptyAreas(ROLLUPS, FILE);
    expect(emptyAreaWith(areas, 1001)).toBe(areas.connected[0]);
    for (const code of [1004, 1003, 4002, 9999]) {
      expect(emptyAreaWith(areas, code)).toBeNull();
    }
  });
});

it("groups an area's committees by town and LD", () => {
  const groups = groupByDistrict([
    rollup("GREECE", 1, 1),
    rollup("GREECE", 5, 1),
    rollup("GREECE", 1, 2),
  ]);
  expect(groups.map((g) => [g.legDistrict, codes(g.committees)])).toEqual([
    [1, [1001, 1002]],
    [5, [5001]],
  ]);
});

describe("coverageSummary", () => {
  const areas = [1, 2, 3].map((legDistrict) => ({ cityTown: "GREECE", legDistrict }));
  const ready = (...states: LeaderCoverageState[]): LeaderCoverage => ({
    status: "ready",
    areas: new Map(
      states.map((state, i) => [
        areaKey("GREECE", i + 1),
        { cityTown: "GREECE", legDistrict: i + 1, state, leaders: [], hasOpenInvite: false },
      ]),
    ),
  });

  it.each<[string, LeaderCoverage]>([
    ["No Leader in any of its 3 areas", ready("noLeader", "noLeader", "noLeader")],
    ["No Leader in 2 of 3 areas", ready("noLeader", "noLeader", "hasLeader")],
    [
      "No Leader in 1 of 3 areas · Leader invited in 1 of 3",
      ready("noLeader", "leaderInvited", "hasLeader"),
    ],
    ["A Leader in all 3 areas", ready("hasLeader", "hasLeader", "hasLeader")],
    [
      "A Leader in 2 of 3 areas · Leader invited in 1 of 3",
      ready("hasLeader", "hasLeader", "leaderInvited"),
    ],
    [
      "Leader invited in all 3 areas",
      ready("leaderInvited", "leaderInvited", "leaderInvited"),
    ],
    ["A Leader in 2 of 3 areas · Leader not known in 1 of 3", ready("hasLeader", "hasLeader")],
    ["Leaders not loaded", { status: "error" }],
    ["Loading Leaders…", { status: "loading" }],
  ])("says %j", (words, coverage) => {
    expect(coverageSummary(coverage, areas)).toBe(words);
  });
});
