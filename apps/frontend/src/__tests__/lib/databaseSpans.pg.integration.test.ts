/**
 * The real server Sentry config and Prisma client against PostgreSQL: query
 * spans are sent, and none of the values passed to the queries are.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`; skips without a local
 * test URL.
 */
import type { PrismaClient } from "@prisma/client";
import type * as SentrySdk from "@sentry/nextjs";

interface SentSpan {
  description?: string;
  op?: string;
  start_timestamp: number;
  timestamp: number;
  data: Record<string, unknown>;
}
interface SentTransaction {
  type: "transaction";
  transaction: string;
  spans: SentSpan[];
}

const mockSent: unknown[] = [];
jest.mock("@sentry/nextjs", () => {
  const actual = jest.requireActual<typeof SentrySdk>("@sentry/nextjs");
  return {
    ...actual,
    init: (options: SentrySdk.NodeOptions) =>
      actual.init({
        ...options,
        transport: () => ({
          send: (envelope: unknown) => {
            mockSent.push(JSON.parse(JSON.stringify(envelope)));
            return Promise.resolve({});
          },
          flush: () => Promise.resolve(true),
        }),
      }),
  };
});

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

function sentTransactions(): SentTransaction[] {
  return (mockSent as [unknown, [unknown, unknown][]][])
    .flatMap(([, items]) => items.map(([, payload]) => payload))
    .filter(
      (payload): payload is SentTransaction =>
        (payload as Partial<SentTransaction>).type === "transaction",
    );
}

describePg("database spans in Sentry (PostgreSQL)", () => {
  const originalDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  let Sentry: typeof SentrySdk;
  let prisma: PrismaClient;

  beforeAll(async () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
    await import("../../../sentry.server.config");
    Sentry = await import("@sentry/nextjs");
    prisma = (await import("~/lib/prisma")).default;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await Sentry.close();
    if (originalDsn === undefined) delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    else process.env.NEXT_PUBLIC_SENTRY_DSN = originalDsn;
  });

  beforeEach(() => {
    mockSent.length = 0;
  });

  async function trace(name: string, run: () => Promise<unknown>) {
    await Sentry.startSpan({ name, forceTransaction: true }, async () => {
      await run();
      // The engine reports a query's spans shortly after its result, and one
      // that arrives after the transaction has ended is lost.
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    await Sentry.flush();
    const transaction = sentTransactions().find((t) => t.transaction === name);
    if (!transaction) throw new Error(`${name} was not sent`);
    return transaction.spans;
  }
  const sql = (spans: SentSpan[]) => spans.filter((span) => span.op === "db");

  it("sends each query with its duration and none of its values", async () => {
    const id = "PGSPANVRC1";
    const voter = {
      VRCNUM: id,
      latestRecordEntryYear: 2026,
      latestRecordEntryNumber: 918273,
      lastName: "Pgspanlast",
      firstName: "Pgspanfirst",
      telephone: "5550100999",
      email: "pgspan@example.com",
      DOB: new Date("1931-02-03T00:00:00Z"),
    };
    const values = /pgspan|5550100999|1931-02-03|918273/i;

    const spans = await trace("values", async () => {
      await prisma.voterRecord.create({ data: voter });
      await prisma.voterRecord.updateMany({
        where: { VRCNUM: { in: [id, "PGSPANVRC2"] } },
        data: { middleInitial: "PGSPANMID" },
      });
      await prisma.voterRecord.findMany({
        where: {
          lastName: { contains: "pgspanLAST", mode: "insensitive" },
          DOB: voter.DOB,
          email: { startsWith: "pgspan@" },
        },
      });
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "VRCNUM" FROM "VoterRecord" WHERE "lastName" = ${voter.lastName}`;
        await tx.$executeRaw`DELETE FROM "VoterRecord" WHERE "VRCNUM" = ${id}`;
      });
      // Postgres's own error message quotes the value.
      await expect(
        prisma.$queryRaw`SELECT ${"pgspan-bad"}::text::int`,
      ).rejects.toThrow("pgspan-bad");
    });

    const statements = sql(spans).map((span) => span.description);
    for (const start of ["INSERT", "UPDATE", "SELECT", "DELETE"]) {
      expect(statements).toContainEqual(
        expect.stringMatching(`^${start} .*\\$1`),
      );
    }
    expect(statements).toContain("SELECT $1::text::int");
    for (const span of sql(spans)) {
      expect(span.timestamp).toBeGreaterThanOrEqual(span.start_timestamp);
    }
    expect(JSON.stringify(mockSent)).not.toMatch(values);
  });

  it.each([
    ["findUnique", () => prisma.user.findUnique({ where: { id: "pg-span" } })],
    ["count", () => prisma.user.count({ where: { name: "pg-span" } })],
  ])("prepares and describes a repeated %s once", async (name, run) => {
    const first = sql(await trace(`${name} 1`, run));
    const second = sql(await trace(`${name} 2`, run));

    expect(first).toHaveLength(1);
    expect(second.map((span) => span.description)).toEqual(
      first.map((span) => span.description),
    );
    // What Postgres received, not only what Sentry was sent.
    const prepared = await prisma.$queryRaw<{ statement: string }[]>`
      SELECT statement FROM pg_prepared_statements`;
    const statements = prepared.map(({ statement }) => statement);
    expect(statements).toContain(first[0]?.description);
    expect(statements.join()).not.toContain("traceparent");
  });

  it("shortens long placeholder lists and sends the SQL once", async () => {
    const ids = Array.from({ length: 500 }, (_, i) => `pg-span-${i}`);
    const [span] = sql(
      await trace("list", () =>
        prisma.user.findMany({ where: { id: { in: ids } } }),
      ),
    );
    expect(span?.description).toContain(" IN ($1,…) ");
    expect(span?.data).not.toHaveProperty(["db.statement"]);
  });
});
