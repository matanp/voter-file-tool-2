/**
 * PostgreSQL-backed checks of the /reports rules that are Prisma filters, so
 * only a real database shows they hold:
 * - who may read a report's file (`findReportFile`, behind
 *   GET /api/reports/[id]/file): the user's own finished reports and other
 *   people's public ones, nothing deleted, unfinished, file-less or a voter
 *   import;
 * - the header counts (`loadReportsHub`): the total leaves out failed jobs.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`; skips without a local
 * test URL.
 */
import {
  JobStatus,
  ReportType,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";
import type * as ReportsHub from "~/lib/reportsHub";

// The real module throws at import without R2 credentials; nothing here reads R2.
jest.mock("~/lib/s3Utils", () => ({ getFileMetadata: jest.fn() }));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const ME = "pg-rh-me";
const OTHER = "pg-rh-other";

describePg("reports hub rules (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let hub: typeof ReportsHub;

  async function makeReport(
    id: string,
    data: Partial<Prisma.ReportUncheckedCreateInput> = {},
  ) {
    await prisma.report.create({
      data: {
        id,
        generatedById: ME,
        ReportType: ReportType.VacancyReport,
        status: JobStatus.COMPLETED,
        fileKey: `reports/${id}.pdf`,
        fileType: "pdf",
        title: "LD 17 vacancies",
        ...data,
      },
    });
  }

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
    hub = await import("~/lib/reportsHub");
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE "Report", "User" CASCADE`);
    await prisma.user.createMany({
      data: [
        { id: ME, email: "me@pg-rh.test" },
        { id: OTHER, email: "other@pg-rh.test" },
      ],
    });
    await makeReport("mine");
    await makeReport("others-public", { generatedById: OTHER, public: true });
    await makeReport("others-private", { generatedById: OTHER });
    await makeReport("deleted", { deleted: true });
    await makeReport("failed", { status: JobStatus.FAILED });
    await makeReport("running", { status: JobStatus.PROCESSING });
    await makeReport("no-file", { fileKey: null });
    await makeReport("import", {
      ReportType: ReportType.VoterImport,
      fileKey: "imports/voters.csv",
      fileType: "csv",
    });
    await makeReport("untitled-xlsx", {
      title: null,
      ReportType: ReportType.CommitteeReport,
      fileKey: "reports/roster.xlsx",
      fileType: null,
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  it("serves the user's own report, named by its title", async () => {
    expect(await hub.findReportFile(ME, "mine")).toEqual({
      key: "reports/mine.pdf",
      fileName: "LD 17 vacancies.pdf",
      contentType: "application/pdf",
    });
  });

  it("serves someone else's public report", async () => {
    expect(await hub.findReportFile(ME, "others-public")).toMatchObject({
      key: "reports/others-public.pdf",
    });
  });

  it.each([
    "others-private",
    "deleted",
    "failed",
    "running",
    "no-file",
    "import",
    "does-not-exist",
  ])("finds nothing for %s", async (id) => {
    expect(await hub.findReportFile(ME, id)).toBeNull();
  });

  it("names an untitled report by its type, with the extension from its key", async () => {
    expect(await hub.findReportFile(ME, "untitled-xlsx")).toEqual({
      key: "reports/roster.xlsx",
      fileName: "Committee Roster.xlsx",
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  });

  it("counts usable and running reports in the total, and failed ones apart", async () => {
    const data = await hub.loadReportsHub(ME, { filter: "all", page: 1 });

    // Own: mine, running, no-file, import, untitled-xlsx; others: others-public.
    // Not failed, deleted or others-private.
    expect(data.counts).toEqual({ total: 6, running: 1, failed: 1 });
  });

  it("lists only the user's own reports in the top bar, newest finish first", async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 18, 15, minute));
    await prisma.report.update({
      where: { id: "mine" },
      data: { completedAt: at(1) },
    });
    await prisma.report.update({
      where: { id: "failed" },
      data: { completedAt: at(2) },
    });

    const { recent } = await hub.loadReportJobsStatus(ME);

    const ids = recent.map((r) => r.id);
    // The rest have no finish time, so they come last.
    expect(ids.slice(0, 3)).toEqual(["running", "failed", "mine"]);
    expect(ids.slice(3).sort()).toEqual(["import", "no-file", "untitled-xlsx"]);
  });
});
