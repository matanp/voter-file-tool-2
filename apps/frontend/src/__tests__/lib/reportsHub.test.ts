/**
 * Tests for loadReportsHub, the /reports list loader: which rows each filter
 * asks for, the pinned order, the header counts and the row shape.
 */
import { JobStatus, ReportType } from "@prisma/client";
import {
  PINNED_FAILED_LIMIT,
  loadReportsHub,
  parseReportsHubFilter,
  parseReportsHubPage,
} from "~/lib/reportsHub";
import { prismaMock } from "../utils/mocks";

jest.mock("~/lib/s3Utils", () => ({
  getPresignedReadUrl: jest.fn(() =>
    Promise.resolve("https://files.example/r"),
  ),
  getFileMetadata: jest.fn(() =>
    Promise.resolve({ size: 2048, contentType: "application/pdf" }),
  ),
}));

const USER = "user-1";

function row(overrides: Record<string, unknown>) {
  return {
    id: "r",
    generatedById: USER,
    generatedBy: { name: "Me", email: "me@example.com" },
    ReportType: ReportType.VacancyReport,
    fileKey: null,
    title: "Vacancy Report - November 18, 2026",
    description: null,
    fileType: null,
    public: false,
    status: JobStatus.COMPLETED,
    requestedAt: new Date("2026-11-18T15:00:00Z"),
    completedAt: null,
    deleted: false,
    metadata: null,
    ...overrides,
  };
}

function mockCounts(
  byStatus: Partial<Record<JobStatus, number>>,
  othersPublic = 0,
  listCount = 0,
) {
  (prismaMock.report.groupBy as unknown as jest.Mock).mockResolvedValue(
    Object.entries(byStatus).map(([status, n]) => ({
      status,
      _count: { _all: n },
    })),
  );
  prismaMock.report.count
    .mockResolvedValueOnce(othersPublic)
    .mockResolvedValueOnce(listCount);
}

describe("parse helpers", () => {
  it("falls back to all and page 1", () => {
    expect(parseReportsHubFilter("bogus")).toBe("all");
    expect(parseReportsHubFilter("failed")).toBe("failed");
    expect(parseReportsHubPage(undefined)).toBe(1);
    expect(parseReportsHubPage("-3")).toBe(1);
    expect(parseReportsHubPage("4")).toBe(4);
  });
});

type Row = ReturnType<typeof row>;

/** Answers findMany by what it asks for, so tests don't depend on call order. */
function mockRows({
  running = [],
  failed = [],
  finished = [],
}: {
  running?: Row[];
  failed?: Row[];
  finished?: Row[];
}) {
  prismaMock.report.findMany.mockImplementation(((args: {
    where: { status?: unknown };
    select?: unknown;
  }) => {
    const status = JSON.stringify(args.where.status);
    if (args.select) return Promise.resolve(running.map((r) => ({ id: r.id })));
    if (status === JSON.stringify({ in: ["PENDING", "PROCESSING"] })) {
      return Promise.resolve(running);
    }
    if (status === JSON.stringify({ in: ["FAILED"] }))
      return Promise.resolve(failed);
    return Promise.resolve(finished);
  }) as never);
}

function findManyWheres() {
  return prismaMock.report.findMany.mock.calls.map(
    ([args]) => (args as { where: unknown }).where,
  );
}

describe("loadReportsHub", () => {
  it("counts the user's reports plus other people's public ones", async () => {
    mockCounts({ COMPLETED: 4, PROCESSING: 1, PENDING: 1, FAILED: 2 }, 3, 7);
    mockRows({});

    const data = await loadReportsHub(USER, { filter: "all", page: 1 });

    expect(data.counts).toEqual({ total: 11, running: 2, failed: 2 });
    expect(data.reportCount).toBe(7);
  });

  it("pins running jobs above failed ones and lists finished reports of the user or public", async () => {
    mockCounts({ FAILED: 1, PROCESSING: 1, COMPLETED: 1 }, 0, 1);
    mockRows({
      running: [row({ id: "running", status: JobStatus.PROCESSING })],
      failed: [row({ id: "failed", status: JobStatus.FAILED })],
      finished: [row({ id: "done" })],
    });

    const data = await loadReportsHub(USER, { filter: "all", page: 1 });

    expect(data.pinned.map((r) => r.id)).toEqual(["running", "failed"]);
    expect(data.reports.map((r) => r.id)).toEqual(["done"]);
    expect(data.runningIds).toEqual(["running"]);
    expect(findManyWheres()).toContainEqual({
      deleted: false,
      status: "COMPLETED",
      OR: [{ generatedById: USER }, { public: true }],
    });
  });

  it("pins only the newest failed jobs under All, and all of them under Failed", async () => {
    mockCounts({ FAILED: 9 });
    mockRows({});

    await loadReportsHub(USER, { filter: "all", page: 1 });
    expect(prismaMock.report.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ["FAILED"] },
        }) as unknown,
        take: PINNED_FAILED_LIMIT,
      }),
    );

    prismaMock.report.findMany.mockClear();
    prismaMock.report.count.mockReset();
    prismaMock.report.count.mockResolvedValue(0);
    const data = await loadReportsHub(USER, { filter: "failed", page: 1 });
    expect(prismaMock.report.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ["FAILED"] },
        }) as unknown,
        take: 50,
      }),
    );
    expect(data.reports).toEqual([]);
  });

  it("pins nothing past the first page", async () => {
    mockCounts({ COMPLETED: 30, FAILED: 1, PROCESSING: 1 }, 0, 30);
    mockRows({
      running: [row({ id: "running", status: JobStatus.PROCESSING })],
      failed: [row({ id: "failed", status: JobStatus.FAILED })],
    });

    const data = await loadReportsHub(USER, { filter: "all", page: 2 });

    expect(data.pinned).toEqual([]);
    // Still known, so the status poll keeps working on page 2.
    expect(data.runningIds).toEqual(["running"]);
  });

  it("Public pins nothing and lists public finished reports", async () => {
    mockCounts({}, 1, 1);
    mockRows({
      finished: [
        row({
          id: "pub",
          public: true,
          generatedById: "other",
          generatedBy: { name: "Pat", email: "p@example.com" },
        }),
      ],
    });

    const data = await loadReportsHub(USER, { filter: "public", page: 1 });

    expect(findManyWheres()).toContainEqual({
      deleted: false,
      status: "COMPLETED",
      public: true,
    });
    expect(data.pinned).toEqual([]);
    expect(data.reports[0]).toMatchObject({
      mine: false,
      author: "Pat",
      public: true,
    });
  });

  it("clamps the page to the last one", async () => {
    mockCounts({ COMPLETED: 30 }, 0, 30);
    mockRows({});

    const data = await loadReportsHub(USER, { filter: "mine", page: 9 });

    expect(data.page).toBe(2);
    expect(prismaMock.report.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 25, take: 25 }),
    );
  });

  it("gives a finished row its file link, type and size, and no author when it is the user's", async () => {
    mockCounts({ COMPLETED: 1 }, 0, 1);
    mockRows({ finished: [row({ id: "done", fileKey: "reports/done.pdf" })] });

    const data = await loadReportsHub(USER, { filter: "all", page: 1 });

    expect(data.reports[0]).toMatchObject({
      id: "done",
      fileType: "PDF",
      fileSize: 2048,
      presignedUrl: "https://files.example/r",
      mine: true,
      author: null,
      requestedAt: "2026-11-18T15:00:00.000Z",
    });
  });
});
