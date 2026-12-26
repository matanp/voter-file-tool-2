/**
 * Signed-in home data (ui-makeover/10): scope follows the actual privilege. A
 * Leader's committees are their jurisdictions only; an Admin's are countywide
 * and come with the review-queue counts; below Leader there is no committee data.
 */
import { JobStatus, PrivilegeLevel, type Report } from "@prisma/client";
import {
  HOME_REPORT_LINK_SECONDS,
  loadHomeSummary,
  rankCommittees,
  reportDisplayTitle,
} from "~/components/home/loadHomeSummary";
import { loadCommitteeRollups } from "~/app/api/lib/committeeRollups";
import { countReviewQueues } from "~/app/api/lib/reviewQueueCounts";
import {
  findActiveTerm,
  getUserJurisdictions,
} from "~/app/api/lib/committeeValidation";
import { getPresignedReadUrl } from "~/lib/s3Utils";
import type { EdRollup } from "~/lib/validations/committee";
import { prismaMock } from "../../utils/mocks";
import { selectedRow } from "../../utils/testUtils";

jest.mock("~/lib/lostReports", () => ({
  failLostReports: jest.fn(() => Promise.resolve()),
}));
jest.mock("~/app/api/lib/committeeRollups", () => ({
  loadCommitteeRollups: jest.fn(),
}));
jest.mock("~/app/api/lib/reviewQueueCounts", () => ({
  countReviewQueues: jest.fn(),
}));
jest.mock("~/app/api/lib/committeeValidation", () => ({
  ...jest.requireActual<object>("~/app/api/lib/committeeValidation"),
  findActiveTerm: jest.fn(),
  getUserJurisdictions: jest.fn(),
}));

/** The columns `loadRecentReports` selects. */
type HomeReportRow = Pick<
  Report,
  "id" | "title" | "requestedAt" | "status" | "fileKey"
>;

const TERM = { id: "term-1", label: "2026–2028" };

function rollup(overrides: Partial<EdRollup>): EdRollup {
  return {
    committeeListId: 1,
    cityTown: "ROCHESTER",
    legDistrict: 17,
    electionDistrict: 1,
    filled: 4,
    totalSeats: 4,
    unassignedCount: 0,
    pendingCount: 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
    ...overrides,
  };
}

describe("loadHomeSummary", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(findActiveTerm).mockResolvedValue({
      ...TERM,
      isActive: true,
      startDate: new Date(),
      endDate: new Date(),
      createdAt: new Date(),
    } as Awaited<ReturnType<typeof findActiveTerm>>);
    jest.mocked(loadCommitteeRollups).mockResolvedValue({
      rollups: [],
      maxSeatsPerLted: 4,
    });
    jest.mocked(countReviewQueues).mockResolvedValue({
      pendingReview: 3,
      eligibilityFlags: 2,
      discrepancies: 1,
    });
    prismaMock.report.findMany.mockResolvedValue([]);
  });

  it("scopes a Leader's committees to their jurisdictions and loads no review queues", async () => {
    jest.mocked(getUserJurisdictions).mockResolvedValue([
      {
        id: "j1",
        userId: "leader-1",
        termId: TERM.id,
        cityTown: "ROCHESTER",
        legDistrict: 17,
        createdAt: new Date(),
      },
    ] as Awaited<ReturnType<typeof getUserJurisdictions>>);

    const summary = await loadHomeSummary("leader-1", PrivilegeLevel.Leader);

    expect(getUserJurisdictions).toHaveBeenCalledWith(
      "leader-1",
      TERM.id,
      PrivilegeLevel.Leader,
    );
    expect(loadCommitteeRollups).toHaveBeenCalledWith(
      { termId: TERM.id, OR: [{ cityTown: "ROCHESTER", legDistrict: 17 }] },
      TERM.id,
    );
    expect(countReviewQueues).not.toHaveBeenCalled();
    expect(summary).toMatchObject({
      kind: "committees",
      countywide: false,
      reviewQueues: null,
      committees: {
        jurisdictions: [{ cityTown: "ROCHESTER", legDistrict: 17 }],
      },
    });
  });

  it.each([
    ["the one committee with pending items", [0, 2], 2],
    ["none when several have them", [1, 2], null],
    ["none when nothing is pending", [0, 0], null],
  ])("names %s", async (_case, pendingCounts, expected) => {
    jest.mocked(getUserJurisdictions).mockResolvedValue([]);
    jest.mocked(loadCommitteeRollups).mockResolvedValue({
      rollups: pendingCounts.map((pendingCount, i) =>
        rollup({ committeeListId: i + 1, pendingCount }),
      ),
      maxSeatsPerLted: 4,
    });

    const summary = await loadHomeSummary("leader-1", PrivilegeLevel.Leader);

    expect(summary).toMatchObject({
      committees: { onlyPendingCommitteeId: expected },
    });
  });

  it("gives a Leader with no jurisdictions an empty scope, not the county", async () => {
    jest.mocked(getUserJurisdictions).mockResolvedValue([]);

    const summary = await loadHomeSummary("leader-2", PrivilegeLevel.Leader);

    expect(loadCommitteeRollups).toHaveBeenCalledWith(
      { termId: TERM.id, OR: [] },
      TERM.id,
    );
    expect(summary).toMatchObject({
      kind: "committees",
      committees: { jurisdictions: [], summary: { edCount: 0 } },
    });
  });

  it.each([PrivilegeLevel.Admin, PrivilegeLevel.Developer])(
    "reads countywide for %s and loads the review queues",
    async (level) => {
      jest.mocked(getUserJurisdictions).mockResolvedValue(null);
      jest.mocked(loadCommitteeRollups).mockResolvedValue({
        rollups: [
          rollup({ committeeListId: 1, filled: 4 }),
          rollup({ committeeListId: 2, filled: 1, pendingCount: 1 }),
          rollup({ committeeListId: 3, filled: 2, pendingCount: 4 }),
        ],
        maxSeatsPerLted: 4,
      });

      const summary = await loadHomeSummary("admin-1", level);

      expect(loadCommitteeRollups).toHaveBeenCalledWith(
        { termId: TERM.id },
        TERM.id,
      );
      expect(countReviewQueues).toHaveBeenCalledWith(TERM.id);
      expect(summary.kind).toBe("committees");
      if (summary.kind !== "committees") return;
      expect(summary.countywide).toBe(true);
      expect(summary.reviewQueues).toEqual({
        pendingReview: 3,
        eligibilityFlags: 2,
        discrepancies: 1,
      });
      expect(summary.committees?.summary).toMatchObject({
        edCount: 3,
        vacant: 5,
        pendingCount: 5,
      });
      // Countywide there is no list or pending link; the count is in Needs attention.
      expect(summary.committees?.top).toEqual([]);
      expect(summary.committees?.onlyPendingCommitteeId).toBeNull();
    },
  );

  it.each([PrivilegeLevel.ReadAccess, PrivilegeLevel.RequestAccess])(
    "loads no committee data for %s",
    async (level) => {
      const summary = await loadHomeSummary("user-1", level);

      expect(summary).toEqual({ kind: "basic", reports: [] });
      expect(loadCommitteeRollups).not.toHaveBeenCalled();
      expect(countReviewQueues).not.toHaveBeenCalled();
      expect(getUserJurisdictions).not.toHaveBeenCalled();
    },
  );

  it("shows no committees when there is no active term", async () => {
    jest.mocked(findActiveTerm).mockResolvedValue(null);

    const summary = await loadHomeSummary("admin-1", PrivilegeLevel.Admin);

    expect(summary).toMatchObject({ committees: null, reviewQueues: null });
    expect(loadCommitteeRollups).not.toHaveBeenCalled();
  });

  it("lists only the viewer's own reports, linking ready files", async () => {
    prismaMock.report.findMany.mockResolvedValue(
      selectedRow<HomeReportRow[]>([
        {
          id: "r1",
          title: "Committee roster - Nov 18, 2026",
          requestedAt: new Date("2026-11-18T15:00:00Z"),
          status: JobStatus.COMPLETED,
          fileKey: "reports/r1.xlsx",
        },
        {
          id: "r2",
          title: "Sign-in sheet",
          requestedAt: new Date("2026-11-17T15:00:00Z"),
          status: JobStatus.FAILED,
          fileKey: null,
        },
      ]),
    );
    jest
      .mocked(getPresignedReadUrl)
      .mockResolvedValue("https://files.example/r1.xlsx");

    const summary = await loadHomeSummary("leader-1", PrivilegeLevel.Leader);

    expect(prismaMock.report.findMany.mock.calls[0]?.[0]?.where).toMatchObject({
      generatedById: "leader-1",
      deleted: false,
    });
    expect(summary.reports).toEqual([
      expect.objectContaining({
        id: "r1",
        title: "Committee roster",
        fileUrl: "https://files.example/r1.xlsx",
      }),
      expect.objectContaining({ id: "r2", fileUrl: null }),
    ]);
    expect(getPresignedReadUrl).toHaveBeenCalledTimes(1);
  });
});

describe("loadHomeSummary report links", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("falls back to no link when presigning fails, with a long-lived link otherwise", async () => {
    prismaMock.report.findMany.mockResolvedValue(
      selectedRow<HomeReportRow[]>([
        {
          id: "r1",
          title: "Vacancy report",
          requestedAt: new Date("2026-11-18T15:00:00Z"),
          status: JobStatus.COMPLETED,
          fileKey: "reports/r1.pdf",
        },
      ]),
    );
    jest.mocked(getPresignedReadUrl).mockRejectedValue(new Error("R2 down"));

    const summary = await loadHomeSummary("user-1", PrivilegeLevel.ReadAccess);

    expect(summary.reports).toEqual([
      expect.objectContaining({
        id: "r1",
        status: JobStatus.COMPLETED,
        fileUrl: null,
      }),
    ]);
    expect(getPresignedReadUrl).toHaveBeenCalledWith(
      "reports/r1.pdf",
      HOME_REPORT_LINK_SECONDS,
    );
  });
});

describe("rankCommittees", () => {
  it("puts most open seats first, then most pending, then grid order", () => {
    const ranked = rankCommittees([
      rollup({ committeeListId: 1, filled: 3 }),
      rollup({ committeeListId: 2, filled: 3, pendingCount: 2 }),
      rollup({ committeeListId: 3, filled: 0 }),
      rollup({ committeeListId: 4, filled: 3 }),
    ]);
    expect(ranked.map((r) => r.committeeListId)).toEqual([3, 2, 1, 4]);
  });
});

describe("reportDisplayTitle", () => {
  it("drops the generated date suffix and names untitled reports", () => {
    expect(reportDisplayTitle("Vacancy report - Dec 1, 2026")).toBe(
      "Vacancy report",
    );
    expect(reportDisplayTitle(null)).toBe("Untitled report");
  });
});
