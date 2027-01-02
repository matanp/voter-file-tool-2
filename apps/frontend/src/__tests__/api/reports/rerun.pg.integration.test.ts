/**
 * PostgreSQL-backed checks of POST /api/reports/[id]/rerun: the same row runs
 * again with its saved options, once, only for its owner and only while they
 * may still generate it, and an earlier job's late answer changes nothing.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`; skips without a local
 * test URL.
 */
import { gunzipSync } from "node:zlib";
import {
  JobStatus,
  PrivilegeLevel,
  ReportType,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";
import type { NextRequest } from "next/server";
import type * as GenerateRoute from "~/app/api/generateReport/route";
import type * as ReportCompleteRoute from "~/app/api/reportComplete/route";
import type * as RerunRoute from "~/app/api/reports/[id]/rerun/route";
import type * as LostReports from "~/lib/lostReports";
import type * as ReportsHub from "~/lib/reportsHub";
import { refusalMetadata } from "~/lib/reportRefusal";
import { createWebhookSignature } from "~/lib/webhookUtils";

jest.mock("~/lib/s3Utils", () => ({ getPresignedReadUrl: jest.fn() }));
const mockAuth = jest.fn();
jest.mock("~/auth", () => ({ auth: (): unknown => mockAuth() }));
jest.mock("@sentry/nextjs", () => ({
  captureMessage: jest.fn(),
  captureException: jest.fn(),
  flush: jest.fn(() => Promise.resolve(true)),
}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const ME = "pg-rr-me";
const OTHER = "pg-rr-other";
const ID = "cjld2cjxh0000qzrmn831i7rn";
const HOUR_MS = 60 * 60 * 1000;
const SECRET = "pg-rr-secret";
const OPTIONS = {
  type: "vacancyReport",
  name: "Vacancy Report - November 18, 2026",
  format: "xlsx",
  scope: "jurisdiction",
  cityTown: "GREECE",
  vacancyFilter: "all",
};

describePg("rerunning a failed report (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let generate: typeof GenerateRoute;
  let rerunRoute: typeof RerunRoute;
  let complete: typeof ReportCompleteRoute;
  let lost: typeof LostReports;
  let hub: typeof ReportsHub;
  const originalEnv = process.env;
  const originalFetch = globalThis.fetch;
  const fetchMock = jest.fn();

  const signInAs = (id: string, privilegeLevel: PrivilegeLevel) =>
    mockAuth.mockResolvedValue({
      user: { id, name: "Pat", email: `${id}@test`, privilegeLevel },
    });

  const makeFailed = (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) =>
    prisma.report.create({
      data: {
        id: ID,
        generatedById: ME,
        ReportType: ReportType.VacancyReport,
        title: OPTIONS.name,
        status: JobStatus.FAILED,
        requestedAt: new Date(Date.now() - 48 * HOUR_MS),
        completedAt: new Date(),
        options: OPTIONS,
        ...data,
      },
    });

  const find = () => prisma.report.findUniqueOrThrow({ where: { id: ID } });

  const rerun = () =>
    rerunRoute.POST(
      {
        method: "POST",
        url: `http://localhost/api/reports/${ID}/rerun`,
      } as NextRequest,
      { params: Promise.resolve({ id: ID }) },
    );

  /** The jobs sent to the report server, oldest first. */
  const jobs = () =>
    fetchMock.mock.calls.map(
      ([, init]: [string, { body: Uint8Array }]) =>
        JSON.parse(gunzipSync(init.body).toString()) as Record<string, unknown>,
    );

  async function answer(payload: Record<string, unknown>) {
    const rawBody = JSON.stringify(payload);
    const res = await complete.POST({
      method: "POST",
      url: "http://localhost/api/reportComplete",
      text: () => Promise.resolve(rawBody),
      headers: new Headers({
        "x-webhook-signature": createWebhookSignature(rawBody, SECRET),
      }),
    } as unknown as NextRequest);
    return (await res.json()) as unknown;
  }

  async function giveJurisdiction(cityTown: string) {
    const term = await prisma.committeeTerm.create({
      data: {
        label: "T",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-01-01"),
        isActive: true,
      },
    });
    await prisma.userJurisdiction.create({
      data: { userId: ME, cityTown, termId: term.id, createdById: OTHER },
    });
  }

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      WEBHOOK_SECRET: SECRET,
      START_JOB_SECRET: "start",
    };
    delete process.env.ABLY_API_KEY;
    globalThis.fetch = fetchMock;
    prisma = (await import("~/lib/prisma")).default;
    generate = await import("~/app/api/generateReport/route");
    rerunRoute = await import("~/app/api/reports/[id]/rerun/route");
    complete = await import("~/app/api/reportComplete/route");
    lost = await import("~/lib/lostReports");
    hub = await import("~/lib/reportsHub");
  });

  beforeEach(async () => {
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    fetchMock
      .mockReset()
      .mockImplementation(() =>
        Promise.resolve(Response.json({ success: true, numJobs: 0 })),
      );
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "Report", "User", "CommitteeTerm" CASCADE`,
    );
    await prisma.user.createMany({
      data: [
        { id: ME, email: "me@pg-rr.test" },
        { id: OTHER, email: "other@pg-rr.test" },
      ],
    });
    signInAs(ME, PrivilegeLevel.Admin);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
    if (prisma) await prisma.$disconnect();
  });

  const post = (body: unknown) =>
    generate.POST({
      method: "POST",
      url: "http://localhost/api/generateReport",
      json: () => Promise.resolve(body),
    } as unknown as NextRequest);

  it("saves the options of a drawer report, and not those of other types", async () => {
    await post(OPTIONS);
    await post({ type: "ldCommittees", name: "Legacy", format: "pdf" });

    const rows = await prisma.report.findMany({ orderBy: { title: "asc" } });
    expect(rows.map((r) => r.options)).toEqual([null, OPTIONS]);
  });

  it("runs the same row again with its saved options and its name", async () => {
    await makeFailed({ metadata: refusalMetadata("Too many voters.") });
    const before = Date.now();

    const res = await rerun();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reportId: ID, jobsAhead: 0 });
    expect(jobs()).toEqual([expect.objectContaining(OPTIONS)]);
    const row = await find();
    expect(row).toMatchObject({
      status: "PROCESSING",
      title: OPTIONS.name,
      metadata: null,
      completedAt: null,
    });
    expect(row.requestedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(await prisma.report.count()).toBe(1);

    // Its new start time counts, so the next read doesn't call it lost.
    await lost.failLostReports(ME);
    expect((await find()).status).toBe("PROCESSING");

    await answer({ success: true, jobId: jobs()[0]!.jobId, url: "a.xlsx" });
    expect(await find()).toMatchObject({
      status: "COMPLETED",
      fileKey: "a.xlsx",
    });
  });

  it("keeps the timings of the latest attempt only", async () => {
    const timings = (queueMs: number) => ({ queueMs, totalMs: 9, stages: {} });
    await makeFailed({ status: JobStatus.PROCESSING });
    await answer({ success: false, jobId: ID, timings: timings(1) });
    expect((await find()).timings).toEqual(timings(1));

    await rerun();
    expect((await find()).timings).toBeNull();

    await answer({ success: true, jobId: ID, timings: timings(1) });
    expect((await find()).timings).toBeNull();

    const retry = { success: true, jobId: jobs()[0]!.jobId };
    await answer({ ...retry, timings: timings(2) });
    await answer({ ...retry, timings: timings(3) });
    expect((await find()).timings).toEqual(timings(2));
  });

  it("starts one job for several clicks at once", async () => {
    await makeFailed();

    const replies = await Promise.all([rerun(), rerun(), rerun(), rerun()]);

    expect(replies.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await find()).attempt).toBe(2);
  });

  it("ignores every earlier job's late answer", async () => {
    await makeFailed({
      status: JobStatus.PROCESSING,
      requestedAt: new Date(Date.now() - 2 * HOUR_MS),
    });
    await lost.failLostReports(ME);
    await rerun();
    const skipped = { received: true, skipped: true };

    expect(await answer({ success: true, jobId: ID, url: "old.xlsx" })).toEqual(
      skipped,
    );
    expect(await answer({ success: false, jobId: ID, error: "x" })).toEqual(
      skipped,
    );
    expect(await find()).toMatchObject({ status: "PROCESSING", fileKey: null });

    // The second run is lost too, and a third starts.
    await prisma.report.update({
      where: { id: ID },
      data: { requestedAt: new Date(Date.now() - 2 * HOUR_MS) },
    });
    await lost.failLostReports(ME);
    await rerun();
    const [second, third] = jobs().map((job) => job.jobId);
    expect(
      await answer({ success: true, jobId: second, url: "old.xlsx" }),
    ).toEqual(skipped);

    await answer({ success: true, jobId: third, url: "new.xlsx" });
    expect(await answer({ success: true, jobId: ID, url: "old.xlsx" })).toEqual(
      skipped,
    );
    expect(await find()).toMatchObject({
      status: "COMPLETED",
      fileKey: "new.xlsx",
    });
  });

  it("won't rerun a report that finished, is running, or was deleted", async () => {
    await makeFailed({ status: JobStatus.COMPLETED });
    expect((await rerun()).status).toBe(409);
    await prisma.report.update({
      where: { id: ID },
      data: { status: JobStatus.PROCESSING },
    });
    expect((await rerun()).status).toBe(409);
    await prisma.report.update({
      where: { id: ID },
      data: { status: JobStatus.FAILED, deleted: true },
    });
    expect((await rerun()).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("doesn't let anyone else rerun it, even an Admin and a public report", async () => {
    await makeFailed({ public: true });
    signInAs(OTHER, PrivilegeLevel.Admin);

    expect((await rerun()).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await find()).status).toBe("FAILED");
  });

  it("refuses a Leader who lost the jurisdiction, and leaves the report failed", async () => {
    await makeFailed();
    await giveJurisdiction("PENFIELD");
    signInAs(ME, PrivilegeLevel.Leader);

    const res = await rerun();

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "You do not have access to the requested jurisdiction",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await find()).toMatchObject({ status: "FAILED", attempt: 1 });
  });

  it("lets a Leader rerun a report in their jurisdiction", async () => {
    await makeFailed();
    await giveJurisdiction("GREECE");
    signInAs(ME, PrivilegeLevel.Leader);

    expect((await rerun()).status).toBe(200);
  });

  it("decides petition results from the privilege they have now", async () => {
    await makeFailed({
      ReportType: ReportType.ChangesReport,
      options: {
        ...OPTIONS,
        type: "changesReport",
        dateFrom: "2026-01-01",
        dateTo: "2026-02-01",
        includePetitionOutcomes: true,
      },
    });
    await giveJurisdiction("GREECE");
    signInAs(ME, PrivilegeLevel.Leader);

    await rerun();

    expect(jobs()[0]).toMatchObject({ includePetitionOutcomes: false });
  });

  it("refuses a report with no saved options", async () => {
    await makeFailed({ options: undefined });

    const res = await rerun();

    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).toContain("aren't saved");
    expect((await find()).status).toBe("FAILED");
  });

  it("is failed again, and can be rerun, when the job can't start", async () => {
    await makeFailed({ metadata: refusalMetadata("Old reason.") });
    fetchMock.mockRejectedValueOnce(new Error("down"));

    expect((await rerun()).status).toBe(500);

    expect(await find()).toMatchObject({ status: "FAILED", metadata: null });
    expect((await rerun()).status).toBe(200);
  });

  it("gives the list the options of the user's own failed reports only", async () => {
    await makeFailed();
    const listed = async () => {
      const data = await hub.loadReportsHub(ME, { filter: "all", page: 1 });
      return [...data.pinned, ...data.reports].map((r) => r.options);
    };
    expect(await listed()).toEqual([OPTIONS]);

    await prisma.report.update({
      where: { id: ID },
      data: { status: JobStatus.COMPLETED },
    });
    expect(await listed()).toEqual([null]);
  });
});
