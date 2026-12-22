/**
 * Runs the statewide loader against a real Postgres, in a throwaway schema built from the
 * StatewideVoter migration. Every row here is synthetic.
 *
 * Needs POSTGRES_PRISMA_URL_TEST: a localhost database whose name ends in _test.
 * Run with `pnpm --filter @voter-file-tool/voter-import-processor test:pg`.
 */
import { spawn } from "node:child_process";
import { createWriteStream, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer, type AddressInfo } from "node:net";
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

/** Writes the file's bytes to a zip named like the state's, and returns its path. */
async function writeZip(dir: string, bytes: Buffer, compress = true): Promise<string> {
  const zipPath = join(dir, "AllNYSVoters_20250630.zip");
  const zip = new ZipFile();
  zip.addBuffer(bytes, "AllNYSVoters_20250630.txt", { compress });
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(zipPath));
  return zipPath;
}

/**
 * Starts the real CLI against the test schema. `port` sends it through a proxy; `databaseUrl`
 * replaces the test database altogether.
 */
function startCli(
  zipPath: string,
  { port, databaseUrl, args = [] }: { port?: number; databaseUrl?: string; args?: string[] } = {},
) {
  const url = new URL(databaseUrl ?? TEST_URL!);
  if (databaseUrl === undefined) url.searchParams.set("options", `-csearch_path=${SCHEMA}`);
  if (port !== undefined) url.host = `127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    ["--import", "tsx", join(__dirname, "../cli.ts"), "--zip", zipPath, ...args],
    {
      cwd: join(__dirname, "../../.."),
      env: { ...process.env, STATEWIDE_DATABASE_URL: url.toString() },
      stdio: ["ignore", "pipe", "pipe"],
      // If the CLI hangs, its test fails and Jest can still exit.
      timeout: 20_000,
      killSignal: "SIGKILL",
    },
  );
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.on("close", resolve));
  return { child, exited, output: () => output };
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

  it("loads every field of a hand-written line into its own column", async () => {
    // Written out in the layout PDF's order, not built from STATEWIDE_FIELDS, so a wrong field
    // order or a swapped mapping fails here. Each value is distinct.
    const line =
      '"LAST","FIRST","MIDDLE","SFX","12","1/2","N","MAIN ST","SW","APT","4B","NONSTD","CITY",' +
      '"14600","9999","MAIL1","MAIL2","MAIL3","MAIL4","19700102","F","OTH","GRE","28","101",' +
      '"102","TOWN","103","104","105","106","20241105","2023","PREVCO","PREV ADDR","PREV NAME",' +
      '"VRC1","19900304","VRSRC","IDREQ","IDMET","I","MOVED","20210506","20220708","NY1",' +
      '"HISTORY"\r\n';
    const { importId } = await load(Buffer.from(line, "latin1"));
    const { rows } = await client.query<{ row: unknown }>(
      `SELECT to_jsonb(v) AS row FROM "StatewideVoter" v`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].row).toEqual({
      countyCode: "28",
      VRCNUM: "VRC1",
      sboeid: "NY1",
      lastName: "LAST",
      firstName: "FIRST",
      middleName: "MIDDLE",
      nameSuffix: "SFX",
      houseNumber: "12",
      halfCode: "1/2",
      preDirection: "N",
      streetName: "MAIN ST",
      postDirection: "SW",
      apartmentType: "APT",
      apartment: "4B",
      addressNonStandard: "NONSTD",
      city: "CITY",
      zip5: "14600",
      zip4: "9999",
      dob: "1970-01-02",
      gender: "F",
      enrollment: "OTH",
      otherParty: "GRE",
      electionDistrict: "101",
      legDistrict: "102",
      townCity: "TOWN",
      ward: "103",
      congressionalDistrict: "104",
      senateDistrict: "105",
      assemblyDistrict: "106",
      status: "I",
      reasonCode: "MOVED",
      inactiveDate: "2021-05-06",
      prevCounty: "PREVCO",
      prevName: "PREV NAME",
      prevAddress: "PREV ADDR",
      regDate: "1990-03-04",
      lastVoterDate: "2024-11-05",
      importedFrom: "2025-06-30",
      lastSeenImportId: importId,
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

  it("refuses a bad maintenance_work_mem before reading the file", async () => {
    const source = Readable.from([fileBytes([voter()])]);
    await expect(
      loadStatewideVoters(client, {
        source,
        snapshotDate: "2025-06-30",
        sourceFile: "synthetic.zip",
        maintenanceWorkMem: "lots",
      }),
    ).rejects.toThrow(/maintenance_work_mem/);
    expect(source.readableDidRead).toBe(false);
  });

  it("records loadedAt in UTC whatever the session's time zone", async () => {
    const secondsOff = async () => {
      const { rows } = await client.query<{ off: string }>(
        `SELECT abs(extract(epoch FROM "loadedAt" - (now() AT TIME ZONE 'UTC'))) AS off
           FROM "StatewideVoterImport"`,
      );
      return Number(rows[0].off);
    };
    await client.query(`SET TIME ZONE 'Pacific/Kiritimati'`);
    try {
      await load([voter()]);
      expect(await secondsOff()).toBeLessThan(60);
      // The re-run takes the ON CONFLICT path.
      await client.query(`UPDATE "StatewideVoterImport" SET "loadedAt" = '2000-01-01'`);
      await load([voter()]);
      expect(await secondsOff()).toBeLessThan(60);
    } finally {
      await client.query(`RESET TIME ZONE`);
    }
  });

  it("doesn't warn about staging when the connection is lost after it was dropped", async () => {
    const victim = new Client({ connectionString: TEST_URL });
    victim.on("error", () => {});
    await victim.connect();
    try {
      await victim.query(`SET search_path TO ${SCHEMA}`);
      const { rows } = await victim.query<{ pid: number }>(`SELECT pg_backend_pid() AS pid`);
      const query = victim.query.bind(victim) as (...args: unknown[]) => unknown;
      // Not async: the COPY call must get its stream back, not a promise.
      jest.spyOn(victim, "query").mockImplementation(((...args: unknown[]) =>
        args[0] === `ANALYZE "StatewideVoter"`
          ? client
              .query(`SELECT pg_terminate_backend($1, 5000)`, [rows[0].pid])
              .then(() => query(...args))
          : query(...args)) as unknown as typeof victim.query);
      const logs: string[] = [];
      const result = await loadStatewideVoters(victim, {
        source: Readable.from([fileBytes([voter()])]),
        snapshotDate: "2025-06-30",
        sourceFile: "synthetic.zip",
        log: (message) => logs.push(message),
      });
      expect(result.rowsLoaded).toBe(1);
      expect(logs.join("\n")).toContain("ANALYZE failed");
      expect(logs.join("\n")).not.toContain("couldn't drop");
      expect(await stagingExists()).toBe(false);
    } finally {
      await victim.end().catch(() => {});
    }
  });

  // The .invalid hosts never resolve, so a missing guard can't connect anywhere.
  it.each([
    ["a remote host without --allow-remote", "db.invalid", [], "Refusing non-local target"],
    ["a pooled host", "ep-x-1-pooler.db.invalid", ["--allow-remote"], "Refusing pooled target"],
  ])("CLI: refuses %s", async (_name, host, args, message) => {
    const run = startCli("AllNYSVoters_20250630.zip", {
      databaseUrl: `postgresql://user:hunter2@${host}/db`,
      args,
    });
    expect(await run.exited).toBe(1);
    expect(run.output()).toContain(`[statewide] failed: ${message} ${host}/db`);
    expect(run.output()).not.toContain("hunter2");
  }, 30_000);

  it("CLI: leaves a failing row's values out of the printed error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "statewide-cli-"));
    try {
      // The blank key fails NOT NULL, and Postgres quotes the whole row in the error's detail.
      const row = voter({ lastname: "SYNTHLASTNAME", countyvrnumber: "" });
      const detail = await load([row]).catch((e: { detail?: string }) => e.detail);
      expect(detail).toContain("SYNTHLASTNAME");

      const run = startCli(await writeZip(dir, fileBytes([row])));
      expect(await run.exited).toBe(1);
      expect(run.output()).toContain("[statewide] failed: 23502 ");
      expect(run.output()).not.toContain("SYNTHLASTNAME");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("CLI: a damaged zip whose rows still parse replaces nothing", async () => {
    await load([voter({ countyvrnumber: "KEEP" })]);
    const dir = mkdtempSync(join(tmpdir(), "statewide-cli-"));
    try {
      // Stored, not deflated, so one changed byte still gives a complete, valid row.
      const zipPath = await writeZip(dir, fileBytes([voter()]), false);
      const zip = readFileSync(zipPath);
      zip[zip.indexOf("TESTER")] = "F".charCodeAt(0);
      writeFileSync(zipPath, zip);

      const run = startCli(zipPath);
      expect(await run.exited).toBe(1);
      expect(run.output()).toContain("[statewide] failed: The zip is damaged");
      const { rows } = await client.query(`SELECT "VRCNUM" FROM "StatewideVoter"`);
      expect(rows).toEqual([{ VRCNUM: "KEEP" }]);
      expect(await stagingExists()).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("CLI: reports a lost connection and the leftover staging table", async () => {
    await load([voter({ countyvrnumber: "KEEP" })]);

    const dir = mkdtempSync(join(tmpdir(), "statewide-cli-"));
    const blocker = new Client({ connectionString: TEST_URL });
    let cli: ReturnType<typeof startCli>["child"] | undefined;
    try {
      const zipPath = await writeZip(dir, fileBytes([voter()]));

      // SHARE lets the CLI read the import table but blocks its ACCESS EXCLUSIVE lock, so it
      // stops at a known point: the file is staged and its transaction is open.
      await blocker.connect();
      await blocker.query(`SET search_path TO ${SCHEMA}`);
      await blocker.query("BEGIN");
      await blocker.query(`LOCK TABLE "StatewideVoterImport" IN SHARE MODE`);

      const run = startCli(zipPath);
      cli = run.child;

      let terminated = false;
      while (!terminated && run.child.exitCode === null) {
        const { rowCount } = await client.query(
          `SELECT pg_terminate_backend(a.pid)
             FROM pg_stat_activity a JOIN pg_locks l ON l.pid = a.pid
            WHERE a.datname = current_database() AND NOT l.granted
              AND l.relation = '"StatewideVoterImport"'::regclass`,
        );
        terminated = rowCount === 1;
        if (!terminated) await new Promise((resolve) => setTimeout(resolve, 50));
      }

      expect(await run.exited).toBe(1);
      expect(run.output()).toContain("[statewide] failed: 57P01");
      expect(run.output()).toContain("couldn't drop statewide_voter_staging");
      expect(run.output()).not.toContain("Unhandled");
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

  it("CLI: fails instead of hanging when the server stalls, then half-closes", async () => {
    // More than the socket buffers hold, so the CLI is left with data it can't send.
    const history = "X".repeat(100_000);
    const rows = Array.from({ length: 300 }, () => voter({ voterhistory: history }));

    const target = new URL(TEST_URL!);
    const proxy = createServer({ allowHalfOpen: true }, (down) => {
      const up = connect(Number(target.port || 5432), target.hostname.replace(/[[\]]/g, ""));
      let received = 0;
      let stalled = false;
      down.on("error", () => {});
      up.on("error", () => {});
      up.on("data", (chunk) => stalled || down.write(chunk));
      down.on("data", (chunk) => {
        if (stalled) return;
        received += chunk.length;
        up.write(chunk);
        if (received < 1_000_000) return;
        stalled = true;
        down.pause();
        setTimeout(() => {
          down.end();
          up.destroy();
        }, 500);
      });
    });

    const dir = mkdtempSync(join(tmpdir(), "statewide-cli-"));
    let cli: ReturnType<typeof startCli>["child"] | undefined;
    try {
      const zipPath = await writeZip(dir, fileBytes(rows));
      await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
      const run = startCli(zipPath, { port: (proxy.address() as AddressInfo).port });
      cli = run.child;
      expect(await run.exited).toBe(1);
      expect(run.output()).toContain("[statewide] failed: ");
      expect(run.output()).toContain("couldn't drop statewide_voter_staging");
    } finally {
      cli?.kill();
      proxy.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
