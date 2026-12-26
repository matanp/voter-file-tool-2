/**
 * PostgreSQL-backed checks of failing reports whose job was lost: which ones
 * count, that overlapping reads and a job finishing at the same moment are
 * safe, and that a late success callback still completes the report.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`; skips without a local
 * test URL.
 */
import {
  JobStatus,
  PrivilegeLevel,
  ReportType,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import type { NextRequest } from "next/server";
import type * as LostReports from "~/lib/lostReports";
import type * as ReportsHub from "~/lib/reportsHub";
import type * as HomeSummary from "~/components/home/loadHomeSummary";
import type * as ReportCompleteRoute from "~/app/api/reportComplete/route";
import { createWebhookSignature } from "~/lib/webhookUtils";

// The real module throws at import without R2 credentials; nothing here reads R2.
jest.mock("~/lib/s3Utils", () => ({ getPresignedReadUrl: jest.fn() }));
jest.mock("~/auth", () => ({ auth: jest.fn() }));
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

const ME = "pg-lr-me";
const OTHER = "pg-lr-other";
const MINUTE_MS = 60 * 1000;
const SECRET = "pg-lr-secret";

describePg("lost reports (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let lost: typeof LostReports;
  let hub: typeof ReportsHub;
  let home: typeof HomeSummary;
  let route: typeof ReportCompleteRoute;
  const originalEnv = process.env;

  async function makeReport(
    id: string,
    minutesAgo: number,
    data: Partial<Prisma.ReportUncheckedCreateInput> = {},
  ) {
    await prisma.report.create({
      data: {
        id,
        generatedById: ME,
        ReportType: ReportType.SignInSheet,
        status: JobStatus.PROCESSING,
        title: "Jane Example's sheet",
        requestedAt: new Date(Date.now() - minutesAgo * MINUTE_MS),
        ...data,
      },
    });
  }

  const find = (id: string) =>
    prisma.report.findUniqueOrThrow({ where: { id } });
  const statusOf = async (id: string) => (await find(id)).status;

  function callback(payload: Record<string, unknown>) {
    const rawBody = JSON.stringify(payload);
    const signature = createWebhookSignature(rawBody, SECRET);
    return route.POST({
      method: "POST",
      url: "http://localhost/api/reportComplete",
      text: () => Promise.resolve(rawBody),
      headers: {
        get: (name: string) =>
          name.toLowerCase() === "x-webhook-signature" ? signature : null,
      },
    } as unknown as NextRequest);
  }

  beforeAll(async () => {
    process.env = { ...originalEnv, WEBHOOK_SECRET: SECRET };
    delete process.env.ABLY_API_KEY;
    prisma = (await import("~/lib/prisma")).default;
    lost = await import("~/lib/lostReports");
    hub = await import("~/lib/reportsHub");
    home = await import("~/components/home/loadHomeSummary");
    route = await import("~/app/api/reportComplete/route");
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE "Report", "User" CASCADE`);
    await prisma.user.createMany({
      data: [
        { id: ME, email: "me@pg-lr.test" },
        { id: OTHER, email: "other@pg-lr.test" },
      ],
    });
  });

  afterAll(async () => {
    process.env = originalEnv;
    if (prisma) await prisma.$disconnect();
  });

  it("fails only the user's unfinished reports past their type's cutoff", async () => {
    await makeReport("file-old", 61);
    await makeReport("pending-old", 61, { status: JobStatus.PENDING });
    await makeReport("file-recent", 59);
    await makeReport("import-old", 181, { ReportType: ReportType.VoterImport });
    await makeReport("import-running", 179, {
      ReportType: ReportType.VoterImport,
    });
    await makeReport("done-old", 500, { status: JobStatus.COMPLETED });
    await makeReport("others", 500, { generatedById: OTHER });
    await makeReport("deleted", 500, { deleted: true });

    // The read that marks them already counts them as failed.
    const status = await hub.loadReportJobsStatus(ME);
    expect(status).toMatchObject({
      signature: "file-recent,import-running|3",
      running: 2,
      failed: 3,
    });
    expect(
      status.recent
        .filter((r) => r.lost && r.finishedAt !== null)
        .map((r) => r.id)
        .sort(),
    ).toEqual(["file-old", "import-old", "pending-old"]);

    const rows = await prisma.report.findMany({ orderBy: { id: "asc" } });
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({
      "file-old": "FAILED",
      "pending-old": "FAILED",
      "file-recent": "PROCESSING",
      "import-old": "FAILED",
      "import-running": "PROCESSING",
      "done-old": "COMPLETED",
      others: "PROCESSING",
      deleted: "PROCESSING",
    });
    expect(Sentry.captureMessage).toHaveBeenCalledTimes(3);
  });

  it("shows them as lost in the list, on the load that finds them", async () => {
    await makeReport("old", 61);

    const data = await hub.loadReportsHub(ME, { filter: "all", page: 1 });

    expect(data.pinned).toMatchObject([
      { id: "old", status: "FAILED", lost: true },
    ]);
    expect(data.counts).toMatchObject({ running: 0, failed: 1 });
    expect(data.jobsSignature).toBe(
      (await hub.loadReportJobsStatus(ME)).signature,
    );
  });

  it("shows them as failed on the home page, on the load that finds them", async () => {
    await makeReport("old", 61);

    expect(await home.loadHomeSummary(ME, PrivilegeLevel.ReadAccess)).toEqual({
      kind: "basic",
      reports: [expect.objectContaining({ id: "old", status: "FAILED" })],
    });
  });

  it("sends the report's id, type and age, and not its title", async () => {
    await makeReport("old", 90);

    await lost.failLostReports(ME);

    const [call] = jest.mocked(Sentry.captureMessage).mock.calls;
    expect(call).toEqual([
      "Report job lost",
      expect.objectContaining({
        level: "error",
        tags: { report_type: "SignInSheet" },
        fingerprint: ["report-job-lost", "old"],
        extra: { reportId: "old", ageMinutes: 90 },
      }),
    ]);
    expect(JSON.stringify(call)).not.toContain("Jane");
    expect(Sentry.flush).toHaveBeenCalledTimes(1);
  });

  it("sends one event when several reads overlap", async () => {
    await makeReport("old", 61);

    await Promise.all(
      Array.from({ length: 5 }, () => lost.failLostReports(ME)),
    );

    expect(await statusOf("old")).toBe("FAILED");
    expect(Sentry.captureMessage).toHaveBeenCalledTimes(1);
  });

  it("doesn't wait for Sentry when nothing is lost", async () => {
    await makeReport("recent", 5);

    await lost.failLostReports(ME);

    expect(Sentry.flush).not.toHaveBeenCalled();
  });

  it("leaves a report completed when it finishes just as the check runs", async () => {
    await makeReport("old", 61);
    let check: Promise<void> | undefined;

    await prisma.$transaction(async (tx) => {
      await tx.report.update({
        where: { id: "old" },
        data: { status: JobStatus.COMPLETED, fileKey: "reports/old.pdf" },
      });
      // The check still reads PROCESSING, then its write waits for this row.
      check = lost.failLostReports(ME);
      for (let tries = 0; ; tries++) {
        const [row] = await tx.$queryRaw<{ waiting: bigint }[]>`
          SELECT count(*) AS waiting FROM pg_stat_activity
          WHERE datname = current_database()
            AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        if (row!.waiting > 0n) break;
        if (tries > 100) throw new Error("the check never reached its write");
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    });
    await check;

    expect(await find("old")).toMatchObject({
      status: "COMPLETED",
      fileKey: "reports/old.pdf",
      metadata: null,
    });
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it("sends its own event when a rerun is lost too", async () => {
    await makeReport("old", 61);
    await lost.failLostReports(ME);
    await prisma.report.update({
      where: { id: "old" },
      data: { status: JobStatus.PROCESSING, attempt: 2 },
    });
    await lost.failLostReports(ME);

    const fingerprints = jest
      .mocked(Sentry.captureMessage)
      .mock.calls.map(([, context]) => context);
    expect(fingerprints).toEqual([
      expect.objectContaining({ fingerprint: ["report-job-lost", "old"] }),
      expect.objectContaining({ fingerprint: ["report-job-lost", "oldr2"] }),
    ]);
  });

  it("leaves a rerun alone when it starts just as the check runs", async () => {
    await makeReport("old", 61);
    const findMany = prisma.report.findMany.bind(prisma.report);
    const spy = jest.spyOn(prisma.report, "findMany").mockImplementationOnce(((
      args: Prisma.ReportFindManyArgs,
    ) =>
      findMany(args).then(async (rows) => {
        await prisma.report.update({
          where: { id: "old" },
          data: { attempt: 2, requestedAt: new Date() },
        });
        return rows;
      })) as never);

    await lost.failLostReports(ME);

    expect(spy).toHaveBeenCalled();
    expect(await statusOf("old")).toBe("PROCESSING");
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("completes a report whose success arrives after it was failed as lost", async () => {
    // The callback schema wants a cuid.
    const id = "cjld2cjxh0000qzrmn831i7rn";
    await makeReport(id, 61);
    await lost.failLostReports(ME);
    expect(await statusOf(id)).toBe("FAILED");

    const res = await callback({
      success: true,
      jobId: id,
      url: "reports/late.pdf",
    });

    expect(await res.json()).toEqual({ received: true });
    expect(await find(id)).toMatchObject({
      status: "COMPLETED",
      fileKey: "reports/late.pdf",
      metadata: null,
    });
  });

  it("keeps a late import's own numbers in place of the failure reason", async () => {
    const id = "cjld2cjxh0000qzrmn831i7rn";
    await makeReport(id, 181, { ReportType: ReportType.VoterImport });
    await lost.failLostReports(ME);
    const metadata = {
      recordsProcessed: 3,
      recordsCreated: 1,
      recordsUpdated: 2,
      dropdownsUpdated: false,
    };

    await callback({ success: true, jobId: id, metadata });

    expect(await find(id)).toMatchObject({ status: "COMPLETED", metadata });
  });
});
