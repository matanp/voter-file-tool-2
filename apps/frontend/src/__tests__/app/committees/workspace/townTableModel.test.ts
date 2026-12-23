import {
  buildTownRows,
  sortRows,
  sumCounts,
  zoomedToArea,
} from "~/app/committees/workspace/map/townTableModel";
import type { LeaderCoverage } from "~/app/committees/workspace/map/useLeaderCoverage";
import type { LeaderCoverageState } from "~/lib/committees/leaderCoverage";
import { summarizeEdRollups } from "~/lib/summarizeEdRollups";
import type { EdRollup } from "~/lib/validations/committee";

function rollup(
  committeeListId: number,
  cityTown: string,
  legDistrict: number,
  filled: number,
): EdRollup {
  return {
    committeeListId,
    cityTown,
    legDistrict,
    electionDistrict: committeeListId,
    filled,
    totalSeats: 4,
    unassignedCount: 0,
    pendingCount: 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
  };
}

const ROLLUPS = [
  rollup(1, "GREECE", 1, 0),
  rollup(2, "GREECE", 1, 1),
  rollup(3, "ROCHESTER", 28, 4),
  rollup(4, "ROCHESTER", 29, 0),
  rollup(5, "ROCHESTER", 29, 0),
];

function ready(states: Record<string, LeaderCoverageState>): LeaderCoverage {
  return {
    status: "ready",
    areas: new Map(
      Object.entries(states).map(([key, state]) => {
        const [cityTown = "", ld] = key.split("|");
        return [
          key,
          {
            cityTown,
            legDistrict: Number(ld),
            state,
            leaders: state === "hasLeader" ? ["Pat"] : [],
            hasOpenInvite: state === "leaderInvited",
          },
        ];
      }),
    ),
  };
}

const COVERAGE = ready({
  "GREECE|1": "leaderInvited",
  "ROCHESTER|28": "hasLeader",
  "ROCHESTER|29": "noLeader",
});

describe("buildTownRows", () => {
  it("counts by town and by LD, and an open invite isn't 'no Leader'", () => {
    const rows = buildTownRows(ROLLUPS, COVERAGE);
    expect(rows).toMatchObject([
      { cityTown: "GREECE", committees: 2, empty: 1, openSeats: 7, noLeader: 0 },
      {
        cityTown: "ROCHESTER",
        committees: 3,
        empty: 2,
        openSeats: 8,
        noLeader: 2,
        areas: [
          { legDistrict: 28, committees: 1, noLeader: 0 },
          { legDistrict: 29, committees: 2, noLeader: 2 },
        ],
      },
    ]);
  });

  it("totals match the workspace header's summary", () => {
    const total = sumCounts(buildTownRows(ROLLUPS, COVERAGE));
    const header = summarizeEdRollups(ROLLUPS);
    expect(total.committees).toBe(header.edCount);
    expect(total.openSeats).toBe(header.vacant);
  });

  it.each<[string, LeaderCoverage]>([
    ["is loading", { status: "loading" }],
    ["failed", { status: "error" }],
  ])("has no Leader counts while coverage %s", (_case, coverage) => {
    const rows = buildTownRows(ROLLUPS, coverage);
    expect(rows.map((r) => r.noLeader)).toEqual([null, null]);
    expect(sumCounts(rows).noLeader).toBeNull();
  });

  it("doesn't count an area the response left out as having no Leader", () => {
    const rows = buildTownRows(ROLLUPS, ready({ "GREECE|1": "noLeader", "ROCHESTER|29": "noLeader" }));
    expect(rows.map((r) => r.noLeader)).toEqual([2, null]);
  });
});

describe("zoomedToArea", () => {
  const area = (cityTown: string) => ({ cityTown, legDistrict: 5 });

  it("is every area with the LD when no town is picked", () => {
    const zoom = { town: null, ld: 5 };
    expect([area("GREECE"), area("OGDEN")].map((a) => zoomedToArea(zoom, a))).toEqual([true, true]);
  });

  it("is only the picked town's area otherwise, and none without an LD", () => {
    const zoom = { town: "GREECE", ld: 5 };
    expect([area("GREECE"), area("OGDEN")].map((a) => zoomedToArea(zoom, a))).toEqual([true, false]);
    expect(zoomedToArea({ town: "GREECE", ld: null }, area("GREECE"))).toBe(false);
  });
});

describe("sortRows", () => {
  const rows = [
    { committees: 1, empty: 1, openSeats: 5, noLeader: null },
    { committees: 2, empty: 3, openSeats: 5, noLeader: 0 },
    { committees: 3, empty: 2, openSeats: 9, noLeader: 4 },
  ];
  const order = (...args: Parameters<typeof sortRows>) =>
    sortRows(...args).map((r) => r.committees);

  it("sorts either way, and keeps ties in order", () => {
    expect(order(rows, { key: "empty", direction: "descending" })).toEqual([2, 3, 1]);
    expect(order(rows, { key: "empty", direction: "ascending" })).toEqual([1, 3, 2]);
    expect(order(rows, { key: "openSeats", direction: "descending" })).toEqual([3, 1, 2]);
  });

  it("puts unknown counts last either way", () => {
    expect(order(rows, { key: "noLeader", direction: "descending" })).toEqual([3, 2, 1]);
    expect(order(rows, { key: "noLeader", direction: "ascending" })).toEqual([2, 3, 1]);
  });
});
