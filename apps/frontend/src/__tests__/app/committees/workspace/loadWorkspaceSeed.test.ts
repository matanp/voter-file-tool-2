/**
 * The committees page's server-side first view: which committee's detail it
 * loads, that the detail never holds up the grid, and that it passes the
 * caller's real identity to the same loaders the API routes use (their scope
 * and contact rules are tested through the routes).
 */
import { PrivilegeLevel } from "@prisma/client";

import { loadCommitteeDetail } from "~/app/api/lib/committeeDetail";
import { loadCommitteeGrid, type CommitteeGrid } from "~/app/api/lib/committeeGrid";
import { loadWorkspaceSeed } from "~/app/committees/workspace/loadWorkspaceSeed";
import { parseWorkspaceUrlState } from "~/app/committees/workspace/workspaceUrlState";
import { summarizeEdRollups } from "~/lib/summarizeEdRollups";
import type { CommitteeDetailResponse, EdRollup } from "~/lib/validations/committee";

jest.mock("~/app/api/lib/committeeDetail", () => ({
  loadCommitteeDetail: jest.fn(),
}));
jest.mock("~/app/api/lib/committeeGrid", () => ({ loadCommitteeGrid: jest.fn() }));
jest.mock("@sentry/nextjs", () => ({ captureException: jest.fn() }));

const mockGrid = jest.mocked(loadCommitteeGrid);
const mockDetail = jest.mocked(loadCommitteeDetail);

const rollup = (committeeListId: number, cityTown: string, legDistrict: number) =>
  ({
    committeeListId,
    cityTown,
    legDistrict,
    electionDistrict: committeeListId,
    filled: 1,
    totalSeats: 4,
    unassignedCount: 0,
    pendingCount: committeeListId === 3 ? 1 : 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
  }) satisfies EdRollup;

const ROLLUPS = [
  rollup(1, "GREECE", 1),
  rollup(2, "ROCHESTER", 28),
  rollup(3, "ROCHESTER", 29),
];
const GRID: CommitteeGrid = {
  where: {},
  rollups: ROLLUPS,
  summary: summarizeEdRollups(ROLLUPS),
  filters: {
    towns: ["GREECE", "ROCHESTER"],
    legDistricts: ROLLUPS.map(({ cityTown, legDistrict }) => ({
      cityTown,
      legDistrict,
    })),
  },
  maxSeatsPerLted: 4,
};
const ADMIN = { id: "admin-1", privilegeLevel: PrivilegeLevel.Admin };

const detailOf = (committeeListId: number) =>
  ({ committee: { committeeListId } }) as unknown as CommitteeDetailResponse;

const seedFor = (
  query: string,
  user: Parameters<typeof loadWorkspaceSeed>[0]["user"] = ADMIN,
  hasMap = false,
) =>
  loadWorkspaceSeed({
    user,
    termId: "term-1",
    hasMap,
    url: parseWorkspaceUrlState(new URLSearchParams(query)),
  });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  mockGrid.mockResolvedValue(GRID);
  mockDetail.mockImplementation(async ({ committeeListId }) => ({
    status: "ok",
    detail: detailOf(committeeListId),
  }));
});

describe("loadWorkspaceSeed", () => {
  it.each([
    ["", 1, "the first committee"],
    ["committee=3", 3, "the URL's committee"],
    ["town=ROCHESTER", 2, "the first committee in the URL's town"],
    ["town=ROCHESTER&ld=29", 3, "the first committee in the URL's LD"],
    ["filter=pending", 3, "the first committee with pending items"],
    ["filter=pending&committee=2", 2, "the URL's committee, though nothing in it is pending now"],
    ["filter=nope", 1, "the first committee when the filter is unknown"],
    ["town=NOWHERE", 1, "the first committee when the town is out of scope"],
    ["town=GREECE&committee=3", 1, "a visible committee when the filters hide the URL's"],
  ])("for ?%s loads the detail of %i, %s", async (query, expected) => {
    const seed = await seedFor(query);

    expect(seed?.detail?.committeeListId).toBe(expected);
    await expect(seed?.detail?.response).resolves.toEqual(detailOf(expected));
  });

  it("loads no other committee's detail when the URL's isn't in the grid", async () => {
    const seed = await seedFor("committee=999");
    expect(seed?.grid.rollups).toEqual(ROLLUPS);
    expect(seed?.detail).toBeNull();
    expect(mockDetail).toHaveBeenCalledTimes(1);
    expect(mockDetail).toHaveBeenCalledWith(
      expect.objectContaining({ committeeListId: 999 }),
    );
  });

  it("loads no detail when the URL's committee can't be an id", async () => {
    expect((await seedFor("committee=abc"))?.detail).toBeNull();
    expect(mockDetail).not.toHaveBeenCalled();
  });

  describe("on the map", () => {
    const LEADER = { id: "leader-1", privilegeLevel: PrivilegeLevel.Leader };

    it("loads no detail when the URL names no committee", async () => {
      const seed = await seedFor("view=map&town=GREECE", ADMIN, true);
      expect(seed?.grid.rollups).toEqual(ROLLUPS);
      expect(seed?.detail).toBeNull();
      expect(mockDetail).not.toHaveBeenCalled();
    });

    it("loads the URL's committee even outside the zoom", async () => {
      const seed = await seedFor("view=map&town=GREECE&committee=3", ADMIN, true);
      expect(seed?.detail?.committeeListId).toBe(3);
    });

    it.each([
      ["the term has no boundary file", ADMIN, false],
      ["the user is a Leader", LEADER, true],
    ])("loads the List's first committee when %s", async (_case, user, hasMap) => {
      const seed = await seedFor("view=map", user, hasMap);
      expect(seed?.detail?.committeeListId).toBe(1);
    });
  });

  it("starts the URL committee's detail without waiting for the grid, and loads it once", async () => {
    let releaseGrid: () => void = () => undefined;
    mockGrid.mockReturnValue(
      new Promise((resolve) => {
        releaseGrid = () => resolve(GRID);
      }),
    );
    const pending = seedFor("committee=3");
    expect(mockDetail).toHaveBeenCalledTimes(1);

    releaseGrid();
    await pending;
    expect(mockDetail).toHaveBeenCalledTimes(1);
  });

  it("returns the grid without waiting for the detail", async () => {
    mockDetail.mockReturnValue(new Promise(() => undefined));
    const seed = await seedFor("");
    expect(seed?.grid.rollups).toEqual(ROLLUPS);
  });

  it("passes a Leader's real identity and privilege to both loaders", async () => {
    await seedFor("", { id: "leader-1", privilegeLevel: PrivilegeLevel.Leader });
    const caller = {
      userId: "leader-1",
      privilegeLevel: PrivilegeLevel.Leader,
      termId: "term-1",
    };
    expect(mockGrid).toHaveBeenCalledWith(caller);
    expect(mockDetail).toHaveBeenCalledWith({ ...caller, committeeListId: 1 });
  });

  it.each([
    ["signed out", undefined],
    ["RequestAccess", { id: "u", privilegeLevel: PrivilegeLevel.RequestAccess }],
    ["ReadAccess", { id: "u", privilegeLevel: PrivilegeLevel.ReadAccess }],
    ["no privilege", { id: "u" }],
  ])("loads nothing below Leader (%s)", async (_case, user) => {
    // Not through seedFor: its default would replace `undefined` with an Admin.
    const seed = await loadWorkspaceSeed({
      user,
      termId: "term-1",
      hasMap: true,
      url: parseWorkspaceUrlState(new URLSearchParams("committee=3")),
    });
    expect(seed).toBeNull();
    expect(mockGrid).not.toHaveBeenCalled();
    expect(mockDetail).not.toHaveBeenCalled();
  });

  it("has no detail when no committee is visible", async () => {
    const empty = {
      where: {},
      rollups: [],
      summary: summarizeEdRollups([]),
      filters: { towns: [], legDistricts: [] },
      maxSeatsPerLted: 4,
    };
    mockGrid.mockResolvedValue(empty);
    expect((await seedFor(""))?.detail).toBeNull();
  });

  it("leaves the client to load what fails", async () => {
    mockDetail.mockRejectedValue(new Error("db"));
    const seed = await seedFor("");
    await expect(seed?.detail?.response).resolves.toBeNull();

    mockGrid.mockRejectedValue(new Error("db"));
    await expect(seedFor("committee=3")).resolves.toBeNull();
  });
});
