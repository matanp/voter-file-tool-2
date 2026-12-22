/**
 * Loads the NYS statewide voter file into StatewideVoter.
 *
 *   STATEWIDE_DATABASE_URL=postgresql://user:pass@localhost:5432/db \
 *     pnpm --filter @voter-file-tool/voter-import-processor load:statewide \
 *     --zip /path/to/AllNYSVoters_20250630.zip
 *
 * Options:
 *   --zip <path>          The FOIL zip. Streamed; never extracted.
 *   --snapshot <date>     YYYY-MM-DD. Defaults to the date in an AllNYSVoters_YYYYMMDD name.
 *   --allow-remote        Required for any host but localhost (a Neon branch, say).
 *   --maintenance-work-mem <size>   For the index builds, e.g. 256MB. Default: the server's.
 *
 * Use a direct connection, never a pooler (Neon's `-pooler` host): the load needs one session
 * throughout, for the advisory lock, the LATIN1 client encoding and the staging table.
 *
 * The database URL is read only from STATEWIDE_DATABASE_URL, never from a .env file, so the
 * target is always the one named on the command line. The migration that creates the table
 * must already be applied. Output is step timings and counts only.
 *
 * Size, for the 2025-06-30 file (13.3M rows): about 4 min on a local Postgres 17, ending at
 * 2.5 GB of table and 1.4 GB of indexes. The staging table (about 5 GB) lives until the load
 * commits, so the first load peaks near 10 GB. A re-run also keeps the old rows until it
 * commits, so allow about 14 GB free.
 */
import type { Socket } from "node:net";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { Client } from "pg";
import { parse as parseConnectionString } from "pg-connection-string";
import { loadStatewideVoters } from "./loadStatewideVoters";
import { openZipTextEntry } from "./zipEntry";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * The host pg will actually connect to. Parsed with pg's own parser, since a `?host=` query
 * parameter overrides the URL's host part. A Unix socket path counts as local.
 */
export function connectionTarget(databaseUrl: string): {
  host: string;
  local: boolean;
  pooled: boolean;
} {
  const { host, hostaddr, database } = parseConnectionString(databaseUrl) as {
    host?: string | null;
    hostaddr?: string;
    database?: string | null;
  };
  const isLocal = (h: string) => h.startsWith("/") || LOCAL_HOSTS.has(h);
  const target = host ?? "localhost";
  // Local only if every address pg might use is local.
  const local = isLocal(target) && (hostaddr === undefined || isLocal(hostaddr));
  const pooled = /-pooler\./i.test(target) || /\bpgbouncer=true\b/i.test(databaseUrl);
  return { host: `${hostaddr ?? target}/${database ?? ""}`, local, pooled };
}

export function snapshotFromFileName(fileName: string): string | undefined {
  const match = /AllNYSVoters_(\d{4})(\d{2})(\d{2})/i.exec(fileName);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : undefined;
}

/**
 * Closes our socket as soon as the server closes its side. Otherwise, if the server stops
 * reading mid-COPY and then half-closes, Node waits to flush the queued data, pg never reports
 * the loss, and the load hangs. pg has no public way to reach its socket.
 */
function closeWhenServerCloses(client: Client): void {
  const { stream } = (client as unknown as { connection: { stream: Socket } }).connection;
  stream.once("end", () => stream.destroy());
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      zip: { type: "string" },
      snapshot: { type: "string" },
      "allow-remote": { type: "boolean", default: false },
      "maintenance-work-mem": { type: "string" },
    },
  });
  if (!values.zip) throw new Error("--zip is required");
  const databaseUrl = process.env.STATEWIDE_DATABASE_URL;
  if (!databaseUrl) throw new Error("Set STATEWIDE_DATABASE_URL");

  const target = connectionTarget(databaseUrl);
  if (target.pooled) {
    throw new Error(`Refusing pooled target ${target.host}: use the direct (non -pooler) host`);
  }
  if (!target.local && !values["allow-remote"]) {
    throw new Error(`Refusing non-local target ${target.host} without --allow-remote`);
  }
  const sourceFile = basename(values.zip);
  const snapshotDate = values.snapshot ?? snapshotFromFileName(sourceFile);
  if (!snapshotDate) throw new Error("Pass --snapshot YYYY-MM-DD; the file name has no date");

  const log = (message: string) => console.log(`[statewide] ${message}`);
  log(`target ${target.host}`);
  log(`snapshot ${snapshotDate}`);

  const entry = await openZipTextEntry(values.zip);
  log(`streaming ${entry.name} (${(entry.size / 1e9).toFixed(2)} GB uncompressed)`);
  const client = new Client({ connectionString: databaseUrl });
  // Without a listener, a lost connection crashes Node with an unhandled 'error' event. The
  // query in flight rejects with the same loss, and main().catch reports that.
  client.on("error", () => {});
  const started = Date.now();
  try {
    await client.connect();
    closeWhenServerCloses(client);
    const result = await loadStatewideVoters(client, {
      source: entry.stream,
      snapshotDate,
      sourceFile,
      maintenanceWorkMem: values["maintenance-work-mem"],
      log,
    });
    const { rows } = await client.query<{ counties: string; table: string; indexes: string }>(
      `SELECT count(DISTINCT "countyCode") AS counties,
              pg_size_pretty(pg_table_size('"StatewideVoter"')) AS table,
              pg_size_pretty(pg_indexes_size('"StatewideVoter"')) AS indexes
         FROM "StatewideVoter"`,
    );
    log(`import id ${result.importId}, ${result.rowsLoaded} rows, ${rows[0].counties} counties`);
    log(`table ${rows[0].table}, indexes ${rows[0].indexes}`);
    log(`total ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    entry.close();
    await client.end().catch(() => {});
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // Postgres errors can quote a row's values (a bad date, say); print only the message
    // and code, not the error's detail or where fields.
    const err = error as { message?: string; code?: string };
    console.error(`[statewide] failed: ${err.code ? `${err.code} ` : ""}${err.message ?? error}`);
    process.exit(1);
  });
}
