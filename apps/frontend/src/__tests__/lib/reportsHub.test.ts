/**
 * Tests for loadReportsHub, the /reports list loader: which rows each filter
 * asks for, the pinned order, the header counts and the row shape.
 */
import { refusalMetadata } from "~/lib/reportRefusal";
import { JobStatus, ReportType } from "@prisma/client";
import {
  PINNED_FAILED_LIMIT,
  loadReportJobsStatus,
  loadReportsHub,
} from "~/lib/reportsHub";
import { reportsHubQuerySchema } from "~/lib/validations/reports";
import { prismaMock } from "../utils/mocks";
import * as s3Utils from "~/lib/s3Utils";
import type * as LostReports from "~/lib/lostReports";

jest.mock("~/lib/s3Utils", () => ({
  getPresignedReadUrl: jest.fn(() =>
    Promise.resolve("https://files.example/r"),
  ),
  getFileMetadata: jest.fn(() =>
    Promise.resolve({ size: 2048, contentType: "application/pdf" }),
  ),
}));

// Which reports count as lost is tested in lostReports.pg.integration.test.ts.
jest.mock("~/lib/lostReports", () => ({
  ...jest.requireActual<typeof LostReports>("~/lib/lostReports"),
  failLostReports: jest.fn(() => Promise.resolve()),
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

/** Answers count by what it asks for, so tests don't depend on call order. */
function mockCounts({
  mine = 0,
  failed = 0,
  othersPublic = 0,
  list = 0,
}: {
  mine?: number;
  failed?: number;
  othersPublic?: number;
  list?: number;
}) {
  prismaMock.report.count.mockImplementation(((args: {
    where: Record<string, unknown>;
  }) => {
    const { where } = args;
    if (where.NOT) return Promise.resolve(othersPublic);
    if (where.status === JobStatus.FAILED) return Promise.resolve(failed);
    // The user's own completed and running reports, for the header total.
    if (where.generatedById && (where.status as { in?: unknown })?.in) {
      return Promise.resolve(mine);
    }
    return Promise.resolve(list);
  }) as never);
}

describe("reportsHubQuerySchema", () => {
  it("falls back to all and page 1, and ignores other params", () => {
    expect(reportsHubQuerySchema.parse({})).toEqual({ filter: "all", page: 1 });
    expect(
      reportsHubQuerySchema.parse({
        filter: "failed",
        page: "4",
        qa_agent: "1",
      }),
    ).toEqual({ filter: "failed", page: 4 });
    expect(
      reportsHubQuerySchema.parse({ filter: "bogus", page: "-3" }),
    ).toEqual({ filter: "all", page: 1 });
    expect(reportsHubQuerySchema.parse({ page: "2.5" }).page).toBe(1);
    expect(reportsHubQuerySchema.parse({ page: "99999" }).page).toBe(10000);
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
  it("counts the user's usable and running reports plus other people's public ones, not failed ones", async () => {
    mockCounts({ mine: 5, failed: 3, othersPublic: 3, list: 7 });
    mockRows({
      running: [
        row({ id: "a", status: JobStatus.PROCESSING }),
        row({ id: "b", status: JobStatus.PENDING }),
      ],
    });

    const data = await loadReportsHub(USER, { filter: "all", page: 1 });

    // "8 reports · 2 generating · 3 failed": the failed ones aren't in the 8.
    expect(data.counts).toEqual({ total: 8, running: 2, failed: 3 });
    expect(data.reportCount).toBe(7);
    expect(prismaMock.report.count).toHaveBeenCalledWith({
      where: {
        generatedById: USER,
        deleted: false,
        status: {
          in: [JobStatus.PENDING, JobStatus.PROCESSING, JobStatus.COMPLETED],
        },
      },
    });
  });

  it("pins running jobs above failed ones and lists finished reports of the user or public", async () => {
    mockCounts({ mine: 3, failed: 1, list: 1 });
    mockRows({
      running: [row({ id: "running", status: JobStatus.PROCESSING })],
      failed: [row({ id: "failed", status: JobStatus.FAILED })],
      finished: [row({ id: "done" })],
    });

    const data = await loadReportsHub(USER, { filter: "all", page: 1 });

    expect(data.pinned.map((r) => r.id)).toEqual(["running", "failed"]);
    expect(data.reports.map((r) => r.id)).toEqual(["done"]);
    expect(data.jobsSignature).toBe("running|1");
    expect(data.runningIds).toEqual(["running"]);
    expect(findManyWheres()).toContainEqual({
      deleted: false,
      status: "COMPLETED",
      OR: [{ generatedById: USER }, { public: true }],
    });
  });

  it("pins only the newest failed jobs under All", async () => {
    mockCounts({ mine: 9, failed: 9 });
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
  });

  it("pages through every failed job under Failed, with nothing pinned", async () => {
    // More failed jobs than fit on two pages: the third must be reachable.
    mockCounts({ failed: 60 });
    const failedRow = row({ id: "failed-51", status: JobStatus.FAILED });
    // The status query (`select`) finds no running jobs; any row query gets the row.
    prismaMock.report.findMany.mockImplementation(((args: {
      select?: unknown;
    }) => Promise.resolve(args.select ? [] : [failedRow])) as never);

    const data = await loadReportsHub(USER, { filter: "failed", page: 3 });

    expect(data.reportCount).toBe(60);
    expect(data.totalPages).toBe(3);
    expect(data.page).toBe(3);
    expect(data.pinned).toEqual([]);
    expect(data.reports.map((r) => r.id)).toEqual(["failed-51"]);
    // One row query: the page. No pinned queries.
    const rowQueries = prismaMock.report.findMany.mock.calls.filter(
      ([args]) => !(args as { select?: unknown }).select,
    );
    expect(rowQueries).toHaveLength(1);
    expect(prismaMock.report.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deleted: false,
          status: JobStatus.FAILED,
          generatedById: USER,
        },
        orderBy: { requestedAt: "desc" },
        skip: 50,
        take: 25,
      }),
    );
  });

  it("tells lost, refused and other failed reports apart", async () => {
    mockCounts({ failed: 3 });
    mockRows({
      failed: [
        row({
          id: "lost",
          status: JobStatus.FAILED,
          metadata: { failureReason: "job_lost" },
        }),
        row({ id: "errored", status: JobStatus.FAILED }),
        row({
          id: "refused",
          status: JobStatus.FAILED,
          metadata: refusalMetadata("Too old."),
        }),
      ],
    });

    const data = await loadReportsHub(USER, { filter: "all", page: 1 });

    expect(data.pinned.map((r) => [r.id, r.lost, r.refusal])).toEqual([
      ["lost", true, null],
      ["errored", false, null],
      ["refused", false, "Too old."],
    ]);
  });

  it("pins nothing past the first page", async () => {
    mockCounts({ mine: 32, failed: 1, list: 30 });
    mockRows({
      running: [row({ id: "running", status: JobStatus.PROCESSING })],
      failed: [row({ id: "failed", status: JobStatus.FAILED })],
    });

    const data = await loadReportsHub(USER, { filter: "all", page: 2 });

    expect(data.pinned).toEqual([]);
    // Still known, so the status poll keeps working on page 2.
    expect(data.jobsSignature).toBe("running|1");
    expect(data.runningIds).toEqual(["running"]);
  });

  it("Public pins nothing and lists public finished reports", async () => {
    mockCounts({ othersPublic: 1, list: 1 });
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
    mockCounts({ mine: 30, list: 30 });
    mockRows({});

    const data = await loadReportsHub(USER, { filter: "mine", page: 9 });

    expect(data.page).toBe(2);
    expect(prismaMock.report.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 25, take: 25 }),
    );
  });

  it("gives a finished row its type, and no author when it is the user's", async () => {
    mockCounts({ mine: 1, list: 1 });
    mockRows({ finished: [row({ id: "done", fileKey: "reports/done.pdf" })] });

    const data = await loadReportsHub(USER, { filter: "all", page: 1 });

    expect(data.reports[0]).toMatchObject({
      id: "done",
      fileType: "PDF",
      hasFile: true,
      mine: true,
      author: null,
      requestedAt: "2026-11-18T15:00:00.000Z",
    });
    expect(data.reports[0]).not.toHaveProperty("presignedUrl");
    // A storage request per row would slow every load; files are signed on
    // click by GET /api/reports/[id]/file.
    expect(s3Utils.getFileMetadata).not.toHaveBeenCalled();
    expect(s3Utils.getPresignedReadUrl).not.toHaveBeenCalled();
  });
});

describe("loadReportJobsStatus", () => {
  it("signs the running ids in a stable order and counts every failed job", async () => {
    // More failed jobs than any page of rows: the count, not a row list, decides.
    mockCounts({ failed: 250 });
    mockRows({
      running: [
        row({ id: "b", status: JobStatus.PROCESSING }),
        row({ id: "a", status: JobStatus.PENDING }),
      ],
    });

    expect(await loadReportJobsStatus(USER)).toMatchObject({
      signature: "a,b|250",
      running: 2,
      failed: 250,
    });
  });

  it("lists running reports, then finished ones, with what the top bar needs", async () => {
    mockCounts({ failed: 1 });
    mockRows({
      running: [
        row({ id: "going", status: JobStatus.PROCESSING }),
        // Finished between the two reads, so both have it.
        row({ id: "done", status: JobStatus.PROCESSING }),
      ],
      finished: [
        row({
          id: "done",
          fileKey: "reports/done.pdf",
          completedAt: new Date("2026-11-18T15:01:00Z"),
        }),
        row({
          id: "refused",
          status: JobStatus.FAILED,
          metadata: refusalMetadata("Too many pages."),
          options: {
            type: "signInSheet",
            name: "LD 17",
            format: "pdf",
            scope: "countywide",
            meetingName: "Not for the top bar",
          },
        }),
      ],
    });

    const { recent } = await loadReportJobsStatus(USER);

    expect(recent).toEqual([
      expect.objectContaining({ id: "going", finishedAt: null, rerun: null }),
      expect.objectContaining({
        id: "done",
        status: "COMPLETED",
        fileType: "PDF",
        hasFile: true,
        finishedAt: "2026-11-18T15:01:00.000Z",
        rerun: null,
      }),
      expect.objectContaining({
        id: "refused",
        refusal: "Too many pages.",
        // Rows from before `completedAt` was saved.
        finishedAt: "2026-11-18T15:00:00.000Z",
        rerun: { type: "signInSheet", format: "pdf" },
      }),
    ]);
  });

  it("gives the list the same signature as the poll", async () => {
    mockCounts({ mine: 3, failed: 1, list: 1 });
    mockRows({ running: [row({ id: "x", status: JobStatus.PROCESSING })] });

    const [status, data] = await Promise.all([
      loadReportJobsStatus(USER),
      loadReportsHub(USER, { filter: "public", page: 1 }),
    ]);

    expect(data.jobsSignature).toBe(status.signature);
  });
});
