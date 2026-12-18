/**
 * The committees page's server-side first view: which committee's detail it
 * loads, that the detail never holds up the grid, and that it passes the
 * caller's real identity to the same loaders the API routes use (their scope
 * and contact rules are tested through the routes).
 */
import { PrivilegeLevel } from "@prisma/client";

import { loadCommitteeDetail } from "~/app/api/lib/committeeDetail";
import { loadCommitteeGrid } from "~/app/api/lib/committeeGrid";
import { loadWorkspaceSeed } from "~/app/committees/workspace/loadWorkspaceSeed";
import { parseWorkspaceUrlState } from "~/app/committees/workspace/workspaceUrlState";
import { hasPrivilegeFor } from "~/lib/utils";
import type * as UtilsModule from "~/lib/utils";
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
    pendingCount: 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
  }) satisfies EdRollup;

const ROLLUPS = [
  rollup(1, "GREECE", 1),
  rollup(2, "ROCHESTER", 28),
  rollup(3, "ROCHESTER", 29),
];
const ADMIN = { id: "admin-1", privilegeLevel: PrivilegeLevel.Admin };

const detailOf = (committeeListId: number) =>
  ({ committee: { committeeListId } }) as unknown as CommitteeDetailResponse;

const seedFor = (
  query: string,
  user: Parameters<typeof loadWorkspaceSeed>[0]["user"] = ADMIN,
) =>
  loadWorkspaceSeed({
    user,
    termId: "term-1",
    url: parseWorkspaceUrlState(new URLSearchParams(query)),
  });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  jest
    .mocked(hasPrivilegeFor)
    .mockImplementation(
      jest.requireActual<typeof UtilsModule>("~/lib/utils").hasPrivilegeFor,
    );
  mockGrid.mockResolvedValue({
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
  });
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
    ["town=NOWHERE", 1, "the first committee when the town is out of scope"],
    ["committee=999", 1, "the first committee when the URL's is out of scope"],
    ["town=GREECE&committee=3", 1, "a visible committee when the filters hide the URL's"],
  ])("for ?%s loads the detail of %i, %s", async (query, expected) => {
    const seed = await seedFor(query);

    expect(seed?.detail?.committeeListId).toBe(expected);
    await expect(seed?.detail?.response).resolves.toEqual(detailOf(expected));
  });

  it("starts the URL committee's detail without waiting for the grid, and loads it once", async () => {
    let releaseGrid: () => void = () => undefined;
    const loaded = await mockGrid({} as never);
    mockGrid.mockReturnValue(
      new Promise((resolve) => {
        releaseGrid = () => resolve(loaded);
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
