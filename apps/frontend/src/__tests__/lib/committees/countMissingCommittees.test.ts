import type { Report } from "@prisma/client";
import { withClockAt } from "@voter-file-tool/shared-validators/testClock";
import type { MissingCommittee } from "~/lib/committees/missingCommittees";
import { countMissingCommittees } from "~/lib/committees/countMissingCommittees";
import { findMissingCommittees } from "~/lib/committees/missingCommittees";
import { prismaMock } from "../../utils/mocks";
import { selectedRow } from "../../utils/testUtils";

// Keeps one entry per argument list, as Next's cache does.
jest.mock("next/cache", () => ({
  unstable_cache: (load: (...args: unknown[]) => Promise<unknown>) => {
    const entries = new Map<string, Promise<unknown>>();
    return (...args: unknown[]) => {
      const key = JSON.stringify(args);
      const entry = entries.get(key) ?? load(...args);
      entries.set(key, entry);
      return entry;
    };
  },
}));
jest.mock("~/lib/committees/missingCommittees", () => ({
  findMissingCommittees: jest.fn(),
}));
const mockFind = jest.mocked(findMissingCommittees);

const committee: MissingCommittee = {
  cityTown: "GATES",
  legDistrict: 1,
  electionDistrict: 2,
  voterCount: 10,
};

function mockState(committeeCount: number, newestId: number, importedAt: string) {
  prismaMock.committeeList.aggregate.mockResolvedValue(
    selectedRow<{ _count: number; _max: { id: number } }>({
      _count: committeeCount,
      _max: { id: newestId },
    }),
  );
  prismaMock.report.findFirst.mockResolvedValue(
    selectedRow<Pick<Report, "completedAt">>({
      completedAt: new Date(importedAt),
    }),
  );
}

it("scans the voter file only after a committee change, a voter import or a new day", async () => {
  mockFind.mockResolvedValue({ missing: [committee], unknownTownCodes: [] });
  mockState(10, 10, "2026-10-25");
  await expect(countMissingCommittees("term-1")).resolves.toBe(1);
  await expect(countMissingCommittees("term-1")).resolves.toBe(1);
  expect(mockFind).toHaveBeenCalledTimes(1);

  mockFind.mockResolvedValue({ missing: [], unknownTownCodes: [] });
  mockState(11, 11, "2026-10-25");
  await expect(countMissingCommittees("term-1")).resolves.toBe(0);

  // One deleted and one added leaves the count alone but not the newest id.
  mockState(11, 12, "2026-10-25");
  await countMissingCommittees("term-1");
  mockState(11, 12, "2026-11-25");
  await countMissingCommittees("term-1");
  expect(mockFind).toHaveBeenCalledTimes(4);

  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await withClockAt(tomorrow, () => countMissingCommittees("term-1"));
  expect(mockFind).toHaveBeenCalledTimes(5);
});
