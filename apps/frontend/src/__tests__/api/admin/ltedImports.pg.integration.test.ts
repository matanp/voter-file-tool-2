/**
 * PostgreSQL-backed proof that the bulk LTED imports write what they claim. The
 * unit tests mock $executeRaw, so only a real database can catch a bad column
 * name, cast, or a Prisma array binding (e.g. an all-null text[] column).
 *
 * Run with `pnpm --filter voter-file-tool test:pg`. Skips when there is no
 * local test database URL (see jest.pg.env.cjs).
 */
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import * as xlsx from "xlsx";
import type { NextRequest } from "next/server";
import type { POST as CrosswalkPost } from "~/app/api/admin/crosswalk/import/route";
import type { POST as WeightedPost } from "~/app/api/admin/weightedTable/import/route";

jest.mock("~/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "pg-admin", privilegeLevel: "Admin" },
  }),
}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-lted-term";
const MAX_SEATS = 3;

/** A multipart request whose fields are in-memory .xlsx workbooks. */
function uploadRequest(
  files: Record<
    string,
    { sheetName: string; rows: Record<string, unknown>[]; header?: string[] }
  >,
): NextRequest {
  const uploads = Object.fromEntries(
    Object.entries(files).map(([field, { sheetName, rows, header }]) => {
      const workbook = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(workbook, xlsx.utils.json_to_sheet(rows, { header }), sheetName);
      const buf = xlsx.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
      return [
        field,
        {
          arrayBuffer: async () =>
            buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
        },
      ];
    }),
  );
  return {
    formData: async () => ({ get: (key: string) => uploads[key] ?? null }),
  } as unknown as NextRequest;
}

describePg("LTED imports (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let crosswalkPost: typeof CrosswalkPost;
  let weightedPost: typeof WeightedPost;

  beforeAll(async () => {
    ({ POST: crosswalkPost } = await import("~/app/api/admin/crosswalk/import/route"));
    ({ POST: weightedPost } = await import("~/app/api/admin/weightedTable/import/route"));
    prisma = (await import("~/lib/prisma")).default;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE
        "AuditLog",
        "Seat",
        "CommitteeList",
        "CommitteeTerm",
        "CommitteeGovernanceConfig",
        "LtedDistrictCrosswalk",
        "User"
      CASCADE`,
    );
    await prisma.user.create({
      data: {
        id: "pg-admin",
        email: "pg-admin@internal",
        name: "PG Admin",
        privilegeLevel: PrivilegeLevel.Admin,
      },
    });
  });

  describe("crosswalk import", () => {
    const matrix = (rows: Record<string, unknown>[]) =>
      uploadRequest({ file: { sheetName: "NEW_LTED_Matrix", rows } });

    it("creates, updates and leaves unchanged rows, including all-null columns", async () => {
      const first = await crosswalkPost(
        matrix([
          { town: "080", ward: "17", district: "1", stleg_dist: "131", stsen_dist: "55" },
          { town: "080", ward: "17", district: "2", stleg_dist: "131", stsen_dist: "55" },
          { town: "080", ward: "17", district: "3", stleg_dist: "131", stsen_dist: "55" },
        ]),
      );
      expect(first.status).toBe(200);
      expect(((await first.json()) as { summary: unknown }).summary).toMatchObject({ created: 3, updated: 0 });

      // Every updated row has blank cong/othr districts, so those bind as all-null arrays.
      const second = await crosswalkPost(
        matrix([
          { town: "080", ward: "17", district: "1", stleg_dist: "131", stsen_dist: "55" },
          { town: "080", ward: "17", district: "2", stleg_dist: "136" },
          { town: "080", ward: "17", district: "3", stleg_dist: "137", stsen_dist: "56" },
          { town: "080", ward: "17", district: "4", stleg_dist: "138" },
        ]),
      );
      expect(second.status).toBe(200);
      expect(((await second.json()) as { summary: unknown }).summary).toMatchObject({
        created: 1,
        updated: 2,
        unchanged: 1,
      });

      const stored = await prisma.ltedDistrictCrosswalk.findMany({
        orderBy: { electionDistrict: "asc" },
        select: {
          electionDistrict: true,
          stateAssemblyDistrict: true,
          stateSenateDistrict: true,
          congressionalDistrict: true,
          countyLegDistrict: true,
        },
      });
      expect(stored).toEqual([
        { electionDistrict: 1, stateAssemblyDistrict: "131", stateSenateDistrict: "55", congressionalDistrict: null, countyLegDistrict: null },
        { electionDistrict: 2, stateAssemblyDistrict: "136", stateSenateDistrict: null, congressionalDistrict: null, countyLegDistrict: null },
        { electionDistrict: 3, stateAssemblyDistrict: "137", stateSenateDistrict: "56", congressionalDistrict: null, countyLegDistrict: null },
        { electionDistrict: 4, stateAssemblyDistrict: "138", stateSenateDistrict: null, congressionalDistrict: null, countyLegDistrict: null },
      ]);
      expect(
        await prisma.auditLog.count({ where: { action: "CROSSWALK_IMPORTED" } }),
      ).toBe(2);
    });
  });

  describe("weighted table import", () => {
    const weightedTable = (rows: Record<string, unknown>[], header?: string[]) =>
      uploadRequest({ weightedTable: { sheetName: "Weighted", rows, header } });

    let weightedId: number;
    let storedId: number;

    beforeEach(async () => {
      await prisma.committeeTerm.create({
        data: {
          id: TERM_ID,
          label: "PG LTED term",
          startDate: new Date("2026-01-01"),
          endDate: new Date("2028-12-31"),
          isActive: true,
        },
      });
      await prisma.committeeGovernanceConfig.create({
        data: {
          id: "pg-lted-governance",
          requiredPartyCode: "DEM",
          maxSeatsPerLted: MAX_SEATS,
          requireAssemblyDistrictMatch: true,
          nonOverridableIneligibilityReasons: [],
        },
      });
      const committee = (electionDistrict: number, ltedWeight: number | null) =>
        prisma.committeeList.create({
          data: {
            cityTown: "ROCHESTER",
            legDistrict: 17,
            electionDistrict,
            termId: TERM_ID,
            ltedWeight,
            seats: {
              create: Array.from({ length: MAX_SEATS }, (_, i) => ({
                termId: TERM_ID,
                seatNumber: i + 1,
              })),
            },
          },
        });
      weightedId = (await committee(1, null)).id;
      storedId = (await committee(2, 42)).id;
    });

    const storedWeights = async (id: number) => {
      const row = await prisma.committeeList.findUniqueOrThrow({
        where: { id },
        select: { ltedWeight: true, seats: { select: { weight: true } } },
      });
      return {
        ltedWeight: row.ltedWeight?.toString() ?? null,
        seatWeights: row.seats.map((seat) => seat.weight?.toString() ?? null),
      };
    };

    const unweighted = { ltedWeight: null, seatWeights: Array(MAX_SEATS).fill(null) };
    /** "Weighted Vote" is per seat: each seat stores it unchanged. */
    const weightOf = (weight: string) => ({
      ltedWeight: weight,
      seatWeights: Array(MAX_SEATS).fill(weight),
    });

    beforeEach(async () => {
      await prisma.seat.updateMany({
        where: { committeeListId: storedId },
        data: { weight: 42 },
      });
    });

    const importAudit = () =>
      prisma.auditLog.findMany({ where: { action: "WEIGHTED_TABLE_IMPORTED" } });

    it("sets committee and seat weights, and audits old and new weights of the changed ones", async () => {
      const unchanged = await prisma.committeeList.create({
        data: { cityTown: "ROCHESTER", legDistrict: 17, electionDistrict: 3, termId: TERM_ID, ltedWeight: 9.5 },
      });

      const response = await weightedPost(
        weightedTable([
          { LTED: "17001", "Weighted Vote": 128.5 },
          { LTED: 17002, "Weighted Vote": 0 },
          { LTED: "17003", "Weighted Vote": "9.50" },
        ]),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ success: true, matched: 3, skipped: [] });

      expect(await storedWeights(weightedId)).toEqual(weightOf("128.5"));
      expect(await storedWeights(storedId)).toEqual(weightOf("0"));
      expect((await storedWeights(unchanged.id)).ltedWeight).toBe("9.5");

      const audit = await importAudit();
      expect(audit).toHaveLength(1);
      const first = { committeeListId: weightedId, committee: "ROCHESTER LD 17 ED 1" };
      const second = { committeeListId: storedId, committee: "ROCHESTER LD 17 ED 2" };
      expect(audit[0]?.beforeValue).toEqual({
        weights: [
          { ...first, ltedWeight: null },
          { ...second, ltedWeight: "42" },
        ],
      });
      expect(audit[0]?.afterValue).toMatchObject({
        matched: 3,
        committeesUpdated: 3,
        committeesChanged: 2,
        seatsUpdated: 2 * MAX_SEATS,
        weights: [
          { ...first, ltedWeight: "128.5" },
          { ...second, ltedWeight: "0" },
        ],
      });
    });

    it.each([
      ["a renamed weight column", [{ LTED: "17002", "Weighted Votes": 5 }], ["LTED"], 'Missing: "Weighted Vote"'],
      ["no data rows", [], ["LTED", "Weighted Vote"], "no rows under its header row"],
    ])("refuses a file with %s and changes no weight", async (_name, rows, header, message) => {
      const response = await weightedPost(weightedTable(rows, header));

      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: string }).error).toContain(message);
      expect(await storedWeights(storedId)).toEqual(weightOf("42"));
      expect(await importAudit()).toHaveLength(0);
    });

    it("leaves committees with a blank or unreadable weight alone, and reports them", async () => {
      const third = await prisma.committeeList.create({
        data: { cityTown: "ROCHESTER", legDistrict: 17, electionDistrict: 3, termId: TERM_ID, ltedWeight: 7 },
      });

      const response = await weightedPost(
        weightedTable([
          { LTED: "17001", "Weighted Vote": 3 },
          { LTED: "17002" },
          { LTED: "17003", "Weighted Vote": "n/a" },
        ]),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        success: true,
        matched: 1,
        skipped: [
          { reason: "blankWeight", count: 1, rows: [{ row: 3, lted: "17002" }] },
          { reason: "unreadableWeight", count: 1, rows: [{ row: 4, lted: "17003" }] },
        ],
      });
      expect(await storedWeights(weightedId)).toEqual(weightOf("3"));
      expect(await storedWeights(storedId)).toEqual(weightOf("42"));
      expect((await storedWeights(third.id)).ltedWeight).toBe("7");
    });

    /** Resolves once a query in this database is waiting for another's lock. */
    const untilBlocked = async () => {
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        const [row] = await prisma.$queryRaw<{ waiting: number }[]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
        `;
        if (row && row.waiting > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error("The import never waited for the other transaction");
    };

    const importStoredAs = (weight: number) =>
      weightedPost(weightedTable([{ LTED: "17002", "Weighted Vote": weight }]));

    it("doesn't deadlock with a transaction that updates a seat, then adds a row to its committee", async () => {
      // The order petition-outcomes/record uses. There the new row is a membership;
      // any row that references the committee takes the same foreign-key lock.
      let importing: ReturnType<typeof importStoredAs> | undefined;
      await prisma.$transaction(
        async (tx) => {
          await tx.seat.updateMany({
            where: { committeeListId: storedId, seatNumber: 1 },
            data: { isPetitioned: true },
          });
          importing = importStoredAs(5);
          await untilBlocked();
          await tx.seat.create({
            data: { committeeListId: storedId, termId: TERM_ID, seatNumber: MAX_SEATS + 1 },
          });
        },
        { timeout: 15_000 },
      );

      expect((await importing)?.status).toBe(200);
      expect((await storedWeights(storedId)).ltedWeight).toBe("5");
    });

    it("audits a weight edited by hand during the import as the old weight", async () => {
      let importing: ReturnType<typeof importStoredAs> | undefined;
      await prisma.$transaction(
        async (tx) => {
          await tx.committeeList.update({
            where: { id: storedId },
            data: { ltedWeight: 77 },
          });
          importing = importStoredAs(5);
          await untilBlocked();
        },
        { timeout: 15_000 },
      );

      expect((await importing)?.status).toBe(200);
      expect(await storedWeights(storedId)).toEqual(weightOf("5"));
      expect((await importAudit())[0]?.beforeValue).toMatchObject({
        weights: [{ committeeListId: storedId, ltedWeight: "77" }],
      });
    });

    it("rolls the weights back when the audit row can't be written", async () => {
      // The audit row's user no longer exists, so its foreign key fails.
      await prisma.user.delete({ where: { id: "pg-admin" } });

      const response = await weightedPost(
        weightedTable([
          { LTED: "17001", "Weighted Vote": 3 },
          { LTED: "17002", "Weighted Vote": 5 },
        ]),
      );

      expect(response.status).toBe(500);
      expect(await storedWeights(weightedId)).toEqual(unweighted);
      expect(await storedWeights(storedId)).toEqual(weightOf("42"));
      expect(await importAudit()).toHaveLength(0);
    });
  });
});
