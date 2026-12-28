/**
 * PostgreSQL-backed check that each kind of birth date search finds the right voters, and that
 * the `YYYY-MM-DD` query finds the same ones as the datetime query an older page still sends.
 * Record search and the voter list export both search with `buildPrismaWhereClause`.
 *
 * Needs a database built by `prisma migrate deploy`. Run with
 * `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import type { PrismaClient } from "@prisma/client";
import {
  buildPrismaWhereClause,
  searchQueryFieldSchema,
} from "@voter-file-tool/shared-validators";
import { day } from "~/__tests__/utils/searchTestUtils";
import { SearchFieldProcessor } from "~/lib/searchFieldProcessor";
import type { DateOfBirthValue } from "~/types/searchFields";

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const BIRTH_DATES = {
  oldest: "1850-01-01",
  before: "1960-12-11",
  first: "1960-12-12",
  last: "1960-12-14",
  after: "1960-12-15",
  unknown: null,
};

const utc = (text: string) => `${text}T00:00:00.000Z`;

describePg("birth date searches (PostgreSQL)", () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE "VoterRecord" CASCADE`);
    await prisma.voterRecord.createMany({
      data: Object.entries(BIRTH_DATES).map(([VRCNUM, dob], i) => ({
        VRCNUM,
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: i,
        DOB: dob && new Date(utc(dob)),
      })),
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  /** The voters found once the API's schema has accepted `query`. */
  async function found(query: unknown) {
    const rows = await prisma.voterRecord.findMany({
      where: buildPrismaWhereClause([searchQueryFieldSchema.parse(query)]),
      orderBy: { DOB: "asc" },
      select: { VRCNUM: true },
    });
    return rows.map((row) => row.VRCNUM);
  }

  const first = day(BIRTH_DATES.first);
  const last = day(BIRTH_DATES.last);

  it.each<[string, DateOfBirthValue, object, string[]]>([
    [
      "a single day",
      { mode: "single", singleDate: first },
      { values: [utc(first)] },
      ["first"],
    ],
    [
      "a range",
      { mode: "range", range: { startDate: first, endDate: last } },
      { range: { startDate: utc(first), endDate: utc(last) } },
      ["first", "last"],
    ],
    [
      "extend before",
      { mode: "range", singleDate: first, extendBefore: true },
      { range: { startDate: utc("1800-01-01"), endDate: utc(first) } },
      ["oldest", "before", "first"],
    ],
    [
      "extend after",
      { mode: "range", singleDate: last, extendAfter: true },
      { range: { startDate: utc(last), endDate: "2126-12-27T21:42:08.123Z" } },
      ["last", "after"],
    ],
  ])("%s", async (_name, value, olderQuery, voters) => {
    const query = SearchFieldProcessor.convertToQueryField({
      name: "DOB",
      displayName: "Date of Birth",
      compoundType: false,
      type: "DateOfBirth",
      value,
    });
    expect(await found(query)).toEqual(voters);
    expect(await found({ field: "DOB", ...olderQuery })).toEqual(voters);
  });
});
