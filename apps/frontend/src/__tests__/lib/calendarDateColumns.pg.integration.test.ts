/**
 * PostgreSQL-backed checks of the `date` columns: the migration that made them keeps each
 * value's UTC day, a day can hold only one election, and the voter import writes and updates
 * the right day.
 *
 * Needs a database built by `prisma migrate deploy`. Run with
 * `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { PrivilegeLevel, type Prisma, type PrismaClient } from "@prisma/client";
import {
  bulkSaveVoterRecords,
  convertStringToDateTime,
} from "@voter-file-tool/voter-import-processor";
import type { NextRequest } from "next/server";
import type * as ElectionDatesRoute from "~/app/api/admin/electionDates/route";

const mockAuth = jest.fn();
jest.mock("~/auth", () => ({ auth: (): unknown => mockAuth() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const ADMIN_ID = "pg-cdc-admin";
const TERM_ID = "pg-cdc-term";

const MIGRATION = path.join(
  __dirname,
  "../../../prisma/migrations/20261226000000_calendar_date_columns/migration.sql",
);

const CONVERTED: Record<string, string[]> = {
  VoterRecordArchive: ["DOB", "lastUpdate", "originalRegDate"],
  VoterRecord: ["DOB", "lastUpdate", "originalRegDate"],
  CommitteeMembership: ["petitionPrimaryDate", "resignationDateReceived"],
  CommitteeTerm: ["startDate", "endDate"],
  MeetingRecord: ["meetingDate"],
  ElectionDate: ["date"],
};

function migrationStatements(): string[] {
  return readFileSync(MIGRATION, "utf8")
    .split("\n")
    .filter((line) => !line.startsWith("--"))
    .join("\n")
    .split(/;\s*\n/)
    .map((statement) => statement.trim())
    .filter(Boolean);
}

class RollBack extends Error {}

describePg("Calendar Date columns (PostgreSQL)", () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog", "ElectionDate", "CommitteeMembership", "MeetingRecord", "Seat", "CommitteeList", "CommitteeTerm", "VoterRecordArchive", "VoterRecord", "User" CASCADE`,
    );
    await prisma.user.create({
      data: {
        id: ADMIN_ID,
        email: "admin@example.org",
        privilegeLevel: PrivilegeLevel.Admin,
      },
    });
  });

  describe("the migration", () => {
    /** Runs `check` on the old column types, then rolls everything back. */
    async function onOldColumns(
      check: (tx: Prisma.TransactionClient) => Promise<void>,
    ) {
      await prisma
        .$transaction(
          async (tx) => {
            // A cast that depended on the session's zone would move the days below.
            await tx.$executeRawUnsafe(
              `SET LOCAL TIME ZONE 'America/Los_Angeles'`,
            );
            for (const [table, columns] of Object.entries(CONVERTED)) {
              await tx.$executeRawUnsafe(
                `ALTER TABLE "${table}" ${columns
                  .map((c) => `ALTER COLUMN "${c}" TYPE TIMESTAMP(3)`)
                  .join(", ")}`,
              );
            }
            await check(tx);
            throw new RollBack();
          },
          { timeout: 30_000 },
        )
        .catch((error: unknown) => {
          if (!(error instanceof RollBack)) throw error;
        });
    }

    async function migrate(tx: Prisma.TransactionClient) {
      for (const statement of migrationStatements()) {
        await tx.$executeRawUnsafe(statement);
      }
    }

    it("keeps the UTC day of Pacific-midnight, noon and midnight rows", async () => {
      await onOldColumns(async (tx) => {
        for (const sql of [
          `INSERT INTO "VoterRecord" ("VRCNUM", "latestRecordEntryYear", "latestRecordEntryNumber", "DOB", "lastUpdate", "originalRegDate")
           VALUES ('PGCDC1', 2026, 1, '1972-03-05 08:00', '2024-07-01 07:00', '1880-02-29 07:52:58'),
                  ('PGCDC2', 2026, 2, '1972-03-05 00:00', NULL, '2000-02-29 00:00')`,
          `INSERT INTO "VoterRecordArchive" ("VRCNUM", "recordEntryYear", "recordEntryNumber", "DOB", "lastUpdate", "originalRegDate")
           VALUES ('PGCDC1', 2026, 1, '1972-03-05 08:00', '2024-07-01 07:00', NULL)`,
          `INSERT INTO "CommitteeTerm" ("id", "label", "startDate", "endDate")
           VALUES ('${TERM_ID}', 'PG term', '2026-07-01 12:00', '2028-06-30 12:00')`,
          `INSERT INTO "CommitteeList" ("id", "cityTown", "legDistrict", "electionDistrict", "termId")
           VALUES (990001, 'PG TOWN', 1, 1, '${TERM_ID}')`,
          `INSERT INTO "CommitteeMembership" ("id", "voterRecordId", "committeeListId", "termId", "petitionPrimaryDate", "resignationDateReceived")
           VALUES ('pg-cdc-m', 'PGCDC1', 990001, '${TERM_ID}', '2026-06-23 12:00', '2026-10-01 00:00')`,
          `INSERT INTO "MeetingRecord" ("id", "meetingDate", "createdById")
           VALUES ('pg-cdc-meeting', '2026-11-05 12:00', '${ADMIN_ID}')`,
          `INSERT INTO "ElectionDate" ("date") VALUES ('2026-11-03 00:00')`,
        ]) {
          await tx.$executeRawUnsafe(sql);
        }

        await migrate(tx);

        const types = await tx.$queryRaw<
          { table_name: string; column_name: string }[]
        >`SELECT table_name, column_name FROM information_schema.columns
          WHERE table_schema = current_schema() AND data_type = 'date'`;
        const dateColumns = new Set(
          types.map((t) => `${t.table_name}.${t.column_name}`),
        );
        for (const [table, columns] of Object.entries(CONVERTED)) {
          for (const column of columns) {
            expect(dateColumns).toContain(`${table}.${column}`);
          }
        }

        const days = (table: string) =>
          tx.$queryRawUnsafe(
            `SELECT ${CONVERTED[table]!.map((c) => `"${c}"::text`).join(", ")}
             FROM "${table}" ORDER BY "${table}"::text`,
          );
        expect(await days("VoterRecord")).toEqual([
          {
            DOB: "1972-03-05",
            lastUpdate: "2024-07-01",
            originalRegDate: "1880-02-29",
          },
          { DOB: "1972-03-05", lastUpdate: null, originalRegDate: "2000-02-29" },
        ]);
        expect(await days("VoterRecordArchive")).toEqual([
          { DOB: "1972-03-05", lastUpdate: "2024-07-01", originalRegDate: null },
        ]);
        expect(await days("CommitteeTerm")).toEqual([
          { startDate: "2026-07-01", endDate: "2028-06-30" },
        ]);
        expect(await days("CommitteeMembership")).toEqual([
          {
            petitionPrimaryDate: "2026-06-23",
            resignationDateReceived: "2026-10-01",
          },
        ]);
        expect(await days("MeetingRecord")).toEqual([
          { meetingDate: "2026-11-05" },
        ]);
        expect(await days("ElectionDate")).toEqual([{ date: "2026-11-03" }]);
      });
    });

    it("fails, rather than dropping one, when two elections share a day", async () => {
      await expect(
        onOldColumns(async (tx) => {
          await tx.$executeRawUnsafe(
            `INSERT INTO "ElectionDate" ("date") VALUES ('2026-11-03 00:00'), ('2026-11-03 12:00')`,
          );
          await migrate(tx);
        }),
      ).rejects.toThrow(/23505/);
    });
  });

  describe("a second election on the same day", () => {
    it("is refused by the database, whatever its time", async () => {
      await prisma.electionDate.create({
        data: { date: new Date("2026-11-03T00:00:00.000Z") },
      });

      await expect(
        prisma.electionDate.create({
          data: { date: new Date("2026-11-03T12:00:00.000Z") },
        }),
      ).rejects.toMatchObject({ code: "P2002" });
      expect(await prisma.electionDate.count()).toBe(1);
    });

    it("is refused by the route, which still accepts the days beside it", async () => {
      mockAuth.mockResolvedValue({
        user: {
          id: ADMIN_ID,
          name: "Pat",
          email: "admin@example.org",
          privilegeLevel: PrivilegeLevel.Admin,
        },
      });
      const route: typeof ElectionDatesRoute = await import(
        "~/app/api/admin/electionDates/route"
      );
      const add = async (date: string) =>
        (
          await route.POST(
            new Request("http://localhost/api/admin/electionDates", {
              method: "POST",
              body: JSON.stringify({ date }),
            }) as NextRequest,
          )
        ).status;

      expect(await add("2026-11-03")).toBe(201);
      expect(await add("11/3/2026")).toBe(409);
      expect(await add("2026-11-02")).toBe(201);
      expect(await add("2026-11-04")).toBe(201);
    });
  });

  it("the voter import creates and then updates a voter on the days in the file", async () => {
    const save = (recordEntryNumber: number, days: [string, string, string]) =>
      bulkSaveVoterRecords(
        [
          {
            VRCNUM: "PGCDC3",
            recordEntryYear: 2026,
            recordEntryNumber,
            houseNum: 1,
            electionDistrict: 1,
            DOB: convertStringToDateTime(days[0]),
            lastUpdate: convertStringToDateTime(days[1]),
            originalRegDate: convertStringToDateTime(days[2]),
          },
        ],
        prisma,
      );
    const stored = () =>
      prisma.$queryRaw`SELECT "DOB"::text, "lastUpdate"::text, "originalRegDate"::text FROM "VoterRecord" WHERE "VRCNUM" = 'PGCDC3'`;

    expect(await save(1, ["02/29/1972", "01/01/2026", "12/31/1999"])).toEqual({
      created: 1,
      updated: 0,
    });
    expect(await stored()).toEqual([
      {
        DOB: "1972-02-29",
        lastUpdate: "2026-01-01",
        originalRegDate: "1999-12-31",
      },
    ]);

    expect(await save(2, ["03/01/1972", "12/31/2026", "01/01/2000"])).toEqual({
      created: 0,
      updated: 1,
    });
    expect(await stored()).toEqual([
      {
        DOB: "1972-03-01",
        lastUpdate: "2026-12-31",
        originalRegDate: "2000-01-01",
      },
    ]);
  });
});
