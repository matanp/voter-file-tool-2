/**
 * PostgreSQL-backed checks of a voter import through a file layout: what each county's file
 * leaves in the tables, on its own, again, and after a run that stopped partway.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import type { PrismaClient } from "@prisma/client";
import type { VoterFileLayoutId } from "@voter-file-tool/shared-validators";
import { parseVoterFileFromStream } from "@voter-file-tool/voter-import-processor";

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

/** Files of invented people, in the counties' real formats. */
const fixture = (name: string) =>
  readFileSync(
    path.join(
      __dirname,
      "../../../../../packages/voter-import-processor/src/__tests__/fixtures",
      name,
    ),
    "utf8",
  );

describePg("voter file layouts (PostgreSQL)", () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
  });
  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  beforeEach(async () => {
    for (const method of ["log", "time", "timeEnd"] as const) {
      jest.spyOn(console, method).mockImplementation(() => undefined);
    }
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "CommitteeMembership", "VoterRecordArchive", "VoterRecord", "DropdownLists" CASCADE`,
    );
  });
  afterEach(() => {
    delete process.env.DATABASE_COUNTY_CODE;
    jest.restoreAllMocks();
  });

  const run = (text: string, entry: number, layout: VoterFileLayoutId) =>
    parseVoterFileFromStream(
      Readable.from(Buffer.from(text)),
      2026,
      entry,
      prisma,
      layout,
    );
  const contents = async () => ({
    voters: await prisma.voterRecord.findMany({ orderBy: { VRCNUM: "asc" } }),
    archive: (
      await prisma.voterRecordArchive.findMany({
        orderBy: [{ recordEntryNumber: "asc" }, { VRCNUM: "asc" }],
      })
    ).map(({ id: _id, ...row }) => row),
    dropdowns: await prisma.dropdownLists.findMany(),
  });

  it("updates Onondaga's voters from a later file, though no row has a last-updated date", async () => {
    process.env.DATABASE_COUNTY_CODE = "34";
    const file = fixture("onondaga.csv");
    await expect(run(file, 1, "onondaga")).resolves.toMatchObject({
      recordsCreated: 5,
    });

    // Only the voters without a house number, so that column is blank throughout too.
    const [header, , , blank, unreadable] = file.split("\r\n");
    const later = [header, blank, unreadable]
      .join("\r\n")
      .replace("DREW", "DREWE");
    await expect(run(later, 2, "onondaga")).resolves.toMatchObject({
      recordsCreated: 0,
      recordsUpdated: 2,
    });

    const { voters, archive } = await contents();
    expect(archive).toHaveLength(7);
    expect(voters.find(({ VRCNUM }) => VRCNUM === "B54321")).toMatchObject({
      firstName: "DREWE",
      houseNum: null,
      lastUpdate: null,
      latestRecordEntryNumber: 2,
      CC_WD_Village: "COUNCIL 2",
    });
    expect(voters.find(({ VRCNUM }) => VRCNUM === "A12345")).toMatchObject({
      latestRecordEntryNumber: 1,
      houseNum: 123,
      halfAddress: "B",
    });
  });

  it("changes nothing when the same file arrives twice", async () => {
    await run(fixture("monroe.txt"), 1, "monroe");
    const once = await contents();
    expect(once.voters).toHaveLength(3);

    await expect(
      run(fixture("monroe.txt"), 1, "monroe"),
    ).resolves.toMatchObject({ recordsCreated: 0, recordsUpdated: 0 });
    expect(await contents()).toEqual(once);
  });

  it("leaves everything as it was when the file doesn't fit", async () => {
    await run(fixture("monroe.txt"), 1, "monroe");
    const before = await contents();

    // The same entry, whose archive rows an import that starts writing deletes first.
    await expect(run(fixture("onondaga.csv"), 1, "monroe")).rejects.toThrow(
      "It has 89 columns",
    );
    await expect(run(fixture("onondaga.csv"), 1, "onondaga")).rejects.toThrow(
      "another county's voters",
    );
    expect(await contents()).toEqual(before);
  });

  it("keeps the first rows of a file that stops partway, and the fixed file completes it", async () => {
    const [row] = fixture("monroe.txt").split("\r\n");
    const rows = Array.from({ length: 5001 }, (_, i) =>
      row!.replace("990000001", String(990000001 + i)),
    );
    const broken = [
      ...rows.slice(0, 5000),
      rows[5000]!.replace("990005001", "5001"),
    ];

    await expect(run(broken.join("\r\n"), 1, "monroe")).rejects.toThrow(
      /Row 5001: .* already saved/,
    );
    expect(await prisma.voterRecord.count()).toBe(5000);

    await expect(run(rows.join("\r\n"), 1, "monroe")).resolves.toMatchObject({
      recordsProcessed: 5001,
      recordsCreated: 1,
    });
    expect(await prisma.voterRecord.count()).toBe(5001);
    expect(await prisma.voterRecordArchive.count()).toBe(5001);
    // It saves 10,001 rows, which can take over 5 seconds on a busy machine.
  }, 60000);
});
