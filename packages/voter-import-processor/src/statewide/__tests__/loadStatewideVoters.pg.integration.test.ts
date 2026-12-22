/**
 * Runs the statewide loader against a real Postgres, in a throwaway schema built from the
 * StatewideVoter migration. Every row here is synthetic.
 *
 * Needs POSTGRES_PRISMA_URL_TEST: a localhost database whose name ends in _test.
 * Run with `pnpm --filter @voter-file-tool/voter-import-processor test:pg`.
 */
import { spawn } from "node:child_process";
import { createWriteStream, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Client } from "pg";
import { ZipFile } from "yazl";
import { STATEWIDE_FIELDS, type StatewideField } from "../layout";
import {
  BadDateValuesError,
  EmptyFileError,
  LoadAlreadyRunningError,
  OtherSnapshotLoadedError,
  loadStatewideVoters,
} from "../loadStatewideVoters";

const TEST_URL = process.env.POSTGRES_PRISMA_URL_TEST;
const SCHEMA = "statewide_loader_test";

function assertSafeTestUrl(url: string): void {
  const parsed = new URL(url);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (!local || !parsed.pathname.replace(/^\/+/, "").endsWith("_test")) {
    throw new Error(
      "POSTGRES_PRISMA_URL_TEST must target localhost and a database whose name ends in _test",
    );
  }
}

if (process.env.CI && !TEST_URL) {
  throw new Error("POSTGRES_PRISMA_URL_TEST must be set in CI");
}

const migrationSql = (): string => {
  const dir = join(__dirname, "../../../../../apps/frontend/prisma/migrations");
  const name = readdirSync(dir).find((d) => d.endsWith("_statewide_voter"));
  if (!name) throw new Error("StatewideVoter migration not found");
  return readFileSync(join(dir, name, "migration.sql"), "utf8");
};

type Row = Partial<Record<StatewideField, string>>;

let nextVrcnum = 1;
/** A synthetic voter with every required field filled; override what a test cares about. */
function voter(overrides: Row = {}): Row {
  const n = nextVrcnum++;
  return {
    lastname: "TESTER",
    firstname: `PAT${n}`,
    dob: "19800101",
    gender: "X",
    enrollment: "DEM",
    countycode: "28",
    ed: "1",
    towncity: "SAMPLETOWN",
    cd: "25",
    sd: "56",
    ad: "137",
    countyvrnumber: String(900000000 + n),
    regdate: "20200102",
    status: "A",
    sboeid: `NY${String(n).padStart(18, "0")}`,
    voterhistory: "20241105 GE(P);20221108 GE(E)",
    ...overrides,
  };
}

/** The file's format: every field quoted, CR-LF, Latin-1 bytes. */
function fileBytes(rows: Row[]): Buffer {
  const lines = rows.map((row) =>
    STATEWIDE_FIELDS.map((f) => `"${(row[f] ?? "").replace(/"/g, '""')}"`).join(","),
  );
  return Buffer.from(lines.map((l) => `${l}\r\n`).join(""), "latin1");
}

const describePg = TEST_URL ? describe : describe.skip;

describePg("loadStatewideVoters", () => {
  let client: Client;

  const load = (rows: Row[] | Buffer, snapshotDate = "2025-06-30") =>
    loadStatewideVoters(client, {
      source: Readable.from([Buffer.isBuffer(rows) ? rows : fileBytes(rows)]),
      snapshotDate,
      sourceFile: "synthetic.zip",
    });

  const voterRow = async (countyCode: string, vrcnum: string) => {
    const { rows } = await client.query(
      `SELECT *, to_char(dob, 'YYYY-MM-DD') AS dob_text,
              to_char("regDate", 'YYYY-MM-DD') AS reg_text,
              to_char("importedFrom", 'YYYY-MM-DD') AS imported_text
         FROM "StatewideVoter" WHERE "countyCode" = $1 AND "VRCNUM" = $2`,
      [countyCode, vrcnum],
    );
    return rows[0];
  };

  const structure = async () => {
    const { rows } = await client.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = '"StatewideVoter"'::regclass
       UNION ALL
       SELECT pg_get_indexdef(indexrelid) FROM pg_index
        WHERE indrelid = '"StatewideVoter"'::regclass
       ORDER BY 1`,
    );
    return rows.map((r) => r.def);
  };

  const stagingExists = async () => {
    const { rows } = await client.query(`SELECT to_regclass('statewide_voter_staging') AS t`);
    return rows[0].t !== null;
  };

  beforeAll(async () => {
    assertSafeTestUrl(TEST_URL!);
    client = new Client({ connectionString: TEST_URL });
    await client.connect();
    await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await client.query(`CREATE SCHEMA ${SCHEMA}`);
    await client.query(`SET search_path TO ${SCHEMA}`);
    await client.query(migrationSql());
  });

  afterAll(async () => {
    if (!client) return;
    await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await client.end();
  });

  beforeEach(async () => {
    await client.query(`TRUNCATE "StatewideVoter", "StatewideVoterImport" RESTART IDENTITY`);
  });

  it("maps fields, keeps quoted commas and quotes, and decodes Latin-1", async () => {
    const result = await load([
      voter({
        countycode: "28",
        countyvrnumber: "0001234",
        lastname: "O\"MALLEY-NU\u00d1EZ",
        firstname: "Ren\u00e9e",
        raddnumber: "12",
        rstreetname: "MAIN ST, REAR",
        raddrnonstd: "LOT 4, \"THE PINES\"",
        prevaddress: "1 OLD RD, APT 2",
        prevname: "SM\u00cfTH",
        prevcounty: "ERIE",
        otherparty: "Gre",
        enrollment: "OTH",
        dob: "19751231",
        regdate: "20000229",
        lastvoterdate: "",
        inact_date: "",
        reasoncode: "",
        status: "A",
      }),
    ]);
    expect(result.rowsStaged).toBe(1);
    expect(result.rowsLoaded).toBe(1);

    const row = await voterRow("28", "0001234");
    expect(row).toMatchObject({
      lastName: "O\"MALLEY-NU\u00d1EZ",
      firstName: "Ren\u00e9e",
      houseNumber: "12",
      streetName: "MAIN ST, REAR",
      addressNonStandard: "LOT 4, \"THE PINES\"",
      prevAddress: "1 OLD RD, APT 2",
      prevName: "SM\u00cfTH",
      prevCounty: "ERIE",
      otherParty: "GRE",
      enrollment: "OTH",
      dob_text: "1975-12-31",
      reg_text: "2000-02-29",
      imported_text: "2025-06-30",
      lastSeenImportId: result.importId,
      missingFromLatestImport: false,
    });
  });

  it("stores blank fields as NULL, dates included", async () => {
    await load([
      voter({
        countyvrnumber: "BLANKS1",
        middlename: "",
        otherparty: "",
        ld: "",
        ward: "",
        lastvoterdate: "",
        inact_date: "",
        dob: "",
        regdate: "",
      }),
    ]);
    const row = await voterRow("28", "BLANKS1");
    expect(row).toMatchObject({
      middleName: null,
      otherParty: null,
      legDistrict: null,
      ward: null,
      lastVoterDate: null,
      inactiveDate: null,
      dob: null,
      regDate: null,
    });
  });

  it("keeps VRCNUM raw and keys on county plus VRCNUM", async () => {
    const shared = "00042A";
    await load([
      voter({ countycode: "28", countyvrnumber: shared, sboeid: "NY000000000000000777" }),
      voter({ countycode: "14", countyvrnumber: shared, sboeid: "NY000000000000000777" }),
      voter({ countycode: "28", countyvrnumber: "42A" }),
    ]);
    const { rows } = await client.query(
      `SELECT "countyCode", "VRCNUM" FROM "StatewideVoter" ORDER BY 1, 2`,
    );
    expect(rows).toEqual([
      { countyCode: "14", VRCNUM: shared },
      { countyCode: "28", VRCNUM: shared },
      { countyCode: "28", VRCNUM: "42A" },
    ]);
  });

  it("re-running the same snapshot replaces the rows and restores every index", async () => {
    const before = await structure();
    const first = await load([voter({ countyvrnumber: "R1" }), voter({ countyvrnumber: "R2" })]);
    const second = await load([voter({ countyvrnumber: "R1", lastname: "CHANGED" })]);

    expect(second.importId).toBe(first.importId);
    const { rows } = await client.query(`SELECT "VRCNUM", "lastName" FROM "StatewideVoter"`);
    expect(rows).toEqual([{ VRCNUM: "R1", lastName: "CHANGED" }]);
    const imports = await client.query(`SELECT "rowCount" FROM "StatewideVoterImport"`);
    expect(imports.rows).toEqual([{ rowCount: 1 }]);
    expect(await structure()).toEqual(before);
    expect(before).toEqual(
      expect.arrayContaining([
        expect.stringContaining("PRIMARY KEY (\"countyCode\", \"VRCNUM\")"),
        expect.stringContaining("(sboeid)"),
        expect.stringContaining("(\"lastName\", \"firstName\", dob)"),
        expect.stringContaining("FOREIGN KEY (\"lastSeenImportId\")"),
      ]),
    );
    expect(await stagingExists()).toBe(false);
  });

  it("refuses a different snapshot and leaves the loaded one alone", async () => {
    await load([voter({ countyvrnumber: "KEEP" })]);
    await expect(load([voter()], "2026-01-01")).rejects.toBeInstanceOf(OtherSnapshotLoadedError);
    const { rows } = await client.query(`SELECT "VRCNUM" FROM "StatewideVoter"`);
    expect(rows).toEqual([{ VRCNUM: "KEEP" }]);
  });

  it("rejects dates that aren't YYYYMMDD without touching the loaded rows", async () => {
    await load([voter({ countyvrnumber: "KEEP" })]);
    const error = await load([voter({ dob: "250630" }), voter({ regdate: "2020-01-02" })]).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BadDateValuesError);
    expect((error as BadDateValuesError).counts).toMatchObject({ dob: 1, regdate: 1 });
    expect((error as Error).message).not.toContain("250630");
    const { rows } = await client.query(`SELECT "VRCNUM" FROM "StatewideVoter"`);
    expect(rows).toEqual([{ VRCNUM: "KEEP" }]);
    expect(await stagingExists()).toBe(false);
  });

  it("rolls back to the previous rows when the transform fails", async () => {
    const before = await structure();
    await load([voter({ countyvrnumber: "KEEP" })]);
    // A blank VRCNUM violates NOT NULL partway through the transaction.
    await expect(load([voter(), voter({ countyvrnumber: "" })])).rejects.toThrow(/not-null/);
    await expect(load([voter(), voter({ sboeid: "  " })])).rejects.toThrow(/not-null/);
    const { rows } = await client.query(`SELECT "VRCNUM" FROM "StatewideVoter"`);
    expect(rows).toEqual([{ VRCNUM: "KEEP" }]);
    expect(await structure()).toEqual(before);
  });

  it("fails on a row with the wrong number of fields", async () => {
    const short = Buffer.from('"ONLY","THREE","FIELDS"\r\n', "latin1");
    await expect(load(short)).rejects.toThrow(/missing data/);
    expect(await stagingExists()).toBe(false);
  });

  it("trims padding and stores whitespace-only fields as NULL, keys untouched", async () => {
    await load([
      voter({
        countyvrnumber: " PAD1",
        prevcounty: " ",
        rstreetname: "  MAIN ST ",
        gender: " ",
        otherparty: " wor ",
        lastvoterdate: " ",
        dob: " 19800101 ",
      }),
    ]);
    const row = await voterRow("28", " PAD1");
    expect(row).toMatchObject({
      prevCounty: null,
      streetName: "MAIN ST",
      gender: null,
      otherParty: "WOR",
      lastVoterDate: null,
      dob_text: "1980-01-01",
    });
  });

  it("rejects an 8-digit date that isn't on the calendar, with counts only", async () => {
    const error = await load([voter({ dob: "20250231" }), voter({ inact_date: "00000000" })]).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BadDateValuesError);
    expect((error as BadDateValuesError).counts).toMatchObject({ dob: 1, inact_date: 1 });
    expect((error as Error).message).not.toMatch(/20250231|00000000/);
  });

  it("refuses to start while another load holds the lock", async () => {
    const other = new Client({ connectionString: TEST_URL });
    await other.connect();
    try {
      await other.query(`SELECT pg_advisory_lock(820250630)`);
      await expect(load([voter()])).rejects.toBeInstanceOf(LoadAlreadyRunningError);
    } finally {
      await other.end();
    }
    await expect(load([voter()])).resolves.toMatchObject({ rowsLoaded: 1 });
  });

  it("refuses an empty file and keeps the loaded rows", async () => {
    await load([voter({ countyvrnumber: "KEEP" })]);
    await expect(load(Buffer.alloc(0))).rejects.toBeInstanceOf(EmptyFileError);
    const { rows } = await client.query(`SELECT "VRCNUM" FROM "StatewideVoter"`);
    expect(rows).toEqual([{ VRCNUM: "KEEP" }]);
    expect(await stagingExists()).toBe(false);
  });

  it("CLI: reports a lost connection and the leftover staging table", async () => {
    await load([voter({ countyvrnumber: "KEEP" })]);

    const dir = mkdtempSync(join(tmpdir(), "statewide-cli-"));
    const blocker = new Client({ connectionString: TEST_URL });
    let cli: ReturnType<typeof spawn> | undefined;
    try {
      const zipPath = join(dir, "AllNYSVoters_20250630.zip");
      const zip = new ZipFile();
      zip.addBuffer(fileBytes([voter()]), "AllNYSVoters_20250630.txt");
      zip.end();
      await pipeline(zip.outputStream, createWriteStream(zipPath));

      // SHARE lets the CLI read the import table but blocks its ACCESS EXCLUSIVE lock, so it
      // stops at a known point: the file is staged and its transaction is open.
      await blocker.connect();
      await blocker.query(`SET search_path TO ${SCHEMA}`);
      await blocker.query("BEGIN");
      await blocker.query(`LOCK TABLE "StatewideVoterImport" IN SHARE MODE`);

      const url = new URL(TEST_URL!);
      url.searchParams.set("options", `-csearch_path=${SCHEMA}`);
      const child = spawn(
        process.execPath,
        ["--import", "tsx", join(__dirname, "../cli.ts"), "--zip", zipPath],
        {
          cwd: join(__dirname, "../../.."),
          env: { ...process.env, STATEWIDE_DATABASE_URL: url.toString() },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      cli = child;
      let output = "";
      child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
      const exited = new Promise<number | null>((resolve) => child.on("close", resolve));

      let terminated = false;
      while (!terminated && child.exitCode === null) {
        const { rowCount } = await client.query(
          `SELECT pg_terminate_backend(a.pid)
             FROM pg_stat_activity a JOIN pg_locks l ON l.pid = a.pid
            WHERE a.datname = current_database() AND NOT l.granted
              AND l.relation = '"StatewideVoterImport"'::regclass`,
        );
        terminated = rowCount === 1;
        if (!terminated) await new Promise((resolve) => setTimeout(resolve, 50));
      }

      expect(await exited).toBe(1);
      expect(output).toContain("[statewide] failed: 57P01");
      expect(output).toContain("couldn't drop statewide_voter_staging");
      expect(output).not.toContain("Unhandled");
      expect(await stagingExists()).toBe(true);
      const { rows } = await client.query(`SELECT "VRCNUM" FROM "StatewideVoter"`);
      expect(rows).toEqual([{ VRCNUM: "KEEP" }]);
    } finally {
      cli?.kill();
      await blocker.end();
      rmSync(dir, { recursive: true, force: true });
    }

    // The next run clears the leftover.
    await load([voter()]);
    expect(await stagingExists()).toBe(false);
  }, 30_000);
});
