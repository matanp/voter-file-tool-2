import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Client } from "pg";
import { from as copyFrom } from "pg-copy-streams";
import {
  STAGING_TABLE,
  TABLE_STRUCTURE_SQL,
  badDateCountsSql,
  copyIntoStagingSql,
  createStagingTableSql,
  transformSql,
} from "./sql";

export interface LoadStatewideVotersOptions {
  /** The statewide file's bytes (the .txt inside the zip), Latin-1 CSV. */
  source: Readable;
  /** The file's snapshot date, `YYYY-MM-DD`. */
  snapshotDate: string;
  /** File name for the import record. A name only, not a path. */
  sourceFile: string;
  /**
   * `maintenance_work_mem` for the index builds, for this load's transaction only. Unset keeps
   * the server's setting. Size it to the machine: the builds can use several times this, and
   * 1GB got the server OOM-killed in an 8 GB Docker VM.
   */
  maintenanceWorkMem?: string;
  /** Progress lines. Only step names, counts and timings go here, never row data. */
  log?: (message: string) => void;
}

export interface LoadStatewideVotersResult {
  importId: number;
  rowsStaged: number;
  rowsLoaded: number;
  seconds: Record<string, number>;
}

/** Another load holds the lock on this database. */
export class LoadAlreadyRunningError extends Error {}

/** Arbitrary constant: the advisory lock key for statewide loads. */
const LOAD_LOCK_KEY = 820250630;

/** Another snapshot is already loaded; replacing it needs the re-import merge, not built yet. */
export class OtherSnapshotLoadedError extends Error {}

/** The file has date values that aren't `YYYYMMDD`. Holds a count per field, never values. */
export class BadDateValuesError extends Error {
  constructor(readonly counts: Record<string, number>) {
    super(
      `Date fields with values that aren't blank or YYYYMMDD: ${Object.entries(counts)
        .map(([field, n]) => `${field}=${n}`)
        .join(", ")}`,
    );
  }
}

/** The file has no rows, so loading it would only empty the table. */
export class EmptyFileError extends Error {}

/** The server is too old for the date check (`pg_input_is_valid`). */
export class UnsupportedPostgresError extends Error {}

const SNAPSHOT_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Loads one statewide file into `StatewideVoter`, replacing what's there.
 *
 * 1. `COPY` the file into an all-text, unlogged staging table, with the client encoding set to
 *    LATIN1 so Postgres converts the bytes to UTF-8.
 * 2. In one transaction: record the import, empty `StatewideVoter`, drop its constraints and
 *    indexes, run the `INSERT … SELECT` transform, then recreate them. A failure anywhere rolls
 *    back to the previous contents, indexes included.
 * 3. Drop the staging table, and `ANALYZE`.
 *
 * Only one load runs at a time per database (a session advisory lock). The staging table holds
 * the whole file, PII included, until the load ends; if the process is killed or the connection
 * is lost it stays behind until the next run drops it, or `DROP TABLE statewide_voter_staging`.
 *
 * Idempotent for one snapshot: a re-run replaces the rows and keeps the import id. A different
 * snapshot is refused while one is loaded, since refreshing means merging on
 * (countyCode, VRCNUM) and flagging voters the new file lacks, which isn't built.
 *
 * The client's search_path picks the schema. The caller owns the connection.
 */
export async function loadStatewideVoters(
  client: Client,
  options: LoadStatewideVotersOptions,
): Promise<LoadStatewideVotersResult> {
  const { snapshotDate } = options;
  const log = options.log ?? (() => {});
  if (!SNAPSHOT_DATE.test(snapshotDate)) {
    throw new Error(`snapshotDate must be YYYY-MM-DD, got ${JSON.stringify(snapshotDate)}`);
  }

  const seconds: Record<string, number> = {};
  const timed = async <T>(step: string, run: () => Promise<T>): Promise<T> => {
    const started = Date.now();
    const result = await run();
    seconds[step] = (Date.now() - started) / 1000;
    log(`${step}: ${seconds[step].toFixed(1)} s`);
    return result;
  };

  // Checked first: otherwise an old server fails only after the whole file is staged.
  const { rows: versionRows } = await client.query<{ version: number }>(
    `SELECT current_setting('server_version_num')::int AS version`,
  );
  if (versionRows[0].version < 160000) {
    throw new UnsupportedPostgresError("The statewide load needs Postgres 16 or later");
  }

  // Also checked early: a bad value would otherwise fail only once the file is staged. This
  // setting lasts for this statement; replaceRows sets it for the load's transaction.
  if (options.maintenanceWorkMem) await setMaintenanceWorkMem(client, options.maintenanceWorkMem);

  const { rows: lockRows } = await client.query<{ locked: boolean }>(
    `SELECT pg_try_advisory_lock($1) AS locked`,
    [LOAD_LOCK_KEY],
  );
  if (!lockRows[0].locked) {
    throw new LoadAlreadyRunningError("Another statewide load is running on this database");
  }
  try {
    return await loadUnderLock(client, options, log, timed, seconds);
  } finally {
    await client.query(`SELECT pg_advisory_unlock($1)`, [LOAD_LOCK_KEY]).catch(() => {});
  }
}

/** Sets `maintenance_work_mem` until the current transaction ends. */
async function setMaintenanceWorkMem(client: Client, size: string): Promise<void> {
  await client.query(`SELECT set_config('maintenance_work_mem', $1, true)`, [size]);
}

async function loadUnderLock(
  client: Client,
  options: LoadStatewideVotersOptions,
  log: (message: string) => void,
  timed: <T>(step: string, run: () => Promise<T>) => Promise<T>,
  seconds: Record<string, number>,
): Promise<LoadStatewideVotersResult> {
  const { source, snapshotDate, sourceFile, maintenanceWorkMem } = options;
  await assertNoOtherSnapshot(client, snapshotDate);

  await client.query(`DROP TABLE IF EXISTS ${STAGING_TABLE}`);
  await client.query(createStagingTableSql());
  let stagingDropped = false;
  try {
    const rowsStaged = await timed("copy into staging", async () => {
      await client.query("SET client_encoding = 'LATIN1'");
      try {
        const copy = client.query(copyFrom(copyIntoStagingSql()));
        await pipeline(source, copy);
        return copy.rowCount;
      } finally {
        // Swallowed so a broken connection reports the COPY's own error, not this one.
        await client.query("SET client_encoding = 'UTF8'").catch(() => {});
      }
    });
    log(`rows staged: ${rowsStaged}`);
    if (rowsStaged === 0) throw new EmptyFileError("The file has no rows; nothing was replaced");

    await timed("check dates", async () => {
      const { rows } = await client.query<Record<string, string>>(badDateCountsSql());
      const bad = Object.fromEntries(
        Object.entries(rows[0]).map(([field, n]) => [field, Number(n)]),
      );
      if (Object.values(bad).some((n) => n > 0)) throw new BadDateValuesError(bad);
    });

    const { importId, rowsLoaded } = await replaceRows(client, {
      snapshotDate,
      sourceFile,
      maintenanceWorkMem,
      rowsStaged,
      timed,
    });
    log(`rows loaded: ${rowsLoaded}`);

    await client.query(`DROP TABLE ${STAGING_TABLE}`);
    stagingDropped = true;
    // The rows are committed by now; a failed ANALYZE only leaves planner stats stale.
    await timed("analyze", () => client.query(`ANALYZE "StatewideVoter"`)).catch(
      (error: { message?: string }) =>
        log(`warning: ANALYZE failed (${error.message}); the load is committed, run ANALYZE "StatewideVoter" by hand`),
    );
    return { importId, rowsStaged, rowsLoaded, seconds };
  } finally {
    if (!stagingDropped) {
      await client.query(`DROP TABLE IF EXISTS ${STAGING_TABLE}`).catch(() =>
        log(
          `warning: couldn't drop ${STAGING_TABLE}, so it may still hold the whole file; ` +
            `re-run the load, or run DROP TABLE IF EXISTS ${STAGING_TABLE}`,
        ),
      );
    }
  }
}

async function assertNoOtherSnapshot(client: Client, snapshotDate: string): Promise<void> {
  const { rows } = await client.query<{ snapshot: string }>(
    `SELECT to_char("snapshotDate", 'YYYY-MM-DD') AS snapshot
       FROM "StatewideVoterImport" WHERE "snapshotDate" <> $1::date
      ORDER BY "snapshotDate"`,
    [snapshotDate],
  );
  if (rows.length > 0) {
    throw new OtherSnapshotLoadedError(
      `StatewideVoter already holds snapshot ${rows.map((r) => r.snapshot).join(", ")}; ` +
        `loading ${snapshotDate} over it needs the re-import merge, which isn't built`,
    );
  }
}

async function replaceRows(
  client: Client,
  args: {
    snapshotDate: string;
    sourceFile: string;
    maintenanceWorkMem: string | undefined;
    rowsStaged: number;
    timed: <T>(step: string, run: () => Promise<T>) => Promise<T>;
  },
): Promise<{ importId: number; rowsLoaded: number }> {
  const { snapshotDate, sourceFile, maintenanceWorkMem, rowsStaged, timed } = args;
  await client.query("BEGIN");
  try {
    if (maintenanceWorkMem) await setMaintenanceWorkMem(client, maintenanceWorkMem);
    await client.query(`LOCK TABLE "StatewideVoterImport", "StatewideVoter" IN ACCESS EXCLUSIVE MODE`);
    // Checked again under the lock, in case another load committed since the first check.
    await assertNoOtherSnapshot(client, snapshotDate);

    // loadedAt has no time zone and Prisma reads it as UTC, so don't rely on the column default,
    // which writes the session's local time.
    const { rows: importRows } = await client.query<{ id: number }>(
      `INSERT INTO "StatewideVoterImport" ("snapshotDate", "sourceFile", "rowCount", "loadedAt")
       VALUES ($1::date, $2, 0, now() AT TIME ZONE 'UTC')
       ON CONFLICT ("snapshotDate")
       DO UPDATE SET "sourceFile" = EXCLUDED."sourceFile", "rowCount" = 0,
                     "loadedAt" = EXCLUDED."loadedAt"
       RETURNING id`,
      [snapshotDate, sourceFile],
    );
    const importId = importRows[0].id;

    await client.query(`TRUNCATE "StatewideVoter"`);
    const { rows: structure } = await client.query<{
      kind: string;
      drop_sql: string;
      create_sql: string;
    }>(TABLE_STRUCTURE_SQL);
    for (const { drop_sql } of [...structure].reverse()) await client.query(drop_sql);

    const inserted = await timed("transform into StatewideVoter", () =>
      client.query(transformSql(), [snapshotDate, importId]),
    );
    const rowsLoaded = inserted.rowCount ?? 0;
    if (rowsLoaded !== rowsStaged) {
      // Can't happen with INSERT … SELECT and no filter; checked before COMMIT so a future
      // filter can't silently drop voters.
      throw new Error(`Loaded ${rowsLoaded} rows but staged ${rowsStaged}`);
    }

    await timed("constraints and indexes", async () => {
      for (const { create_sql } of structure) await client.query(create_sql);
    });

    await client.query(`UPDATE "StatewideVoterImport" SET "rowCount" = $1 WHERE id = $2`, [
      rowsLoaded,
      importId,
    ]);
    await client.query("COMMIT");
    return { importId, rowsLoaded };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}
