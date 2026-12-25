// Runs read-only SQL files against the production database: `pnpm db:check:prod <file.sql>...`.
// For the maintainer only, at a terminal. Setup and rules for the files: docs/LOCAL_DEVELOPMENT.md.

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const HOST_ITEM = "vft-prod-db-host";
const PASSWORD_ITEM = "vft-prod-db";
const DB_ROLE = "neondb_owner";
const DB_NAME = "neondb";
// `-w` comes last and without a value, so `security` prompts and the secret stays out of shell history.
// `-T ""` trusts no app with the password, so macOS asks on every read.
const SETUP_COMMANDS = {
  [HOST_ITEM]: `security add-generic-password -a "$USER" -s ${HOST_ITEM} -w`,
  [PASSWORD_ITEM]: `security add-generic-password -a ${DB_ROLE} -s ${PASSWORD_ITEM} -T "" -w`,
};
const SECURITY_ITEM_NOT_FOUND = 44;

/** An expected failure: print its message without a stack trace. */
class Stop extends Error {}

function readKeychainItem(service) {
  const result = spawnSync("security", ["find-generic-password", "-s", service, "-w"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status === SECURITY_ITEM_NOT_FOUND) {
    throw new Stop(`No Keychain item "${service}". Create it with:\n  ${SETUP_COMMANDS[service]}`);
  }
  const value = result.stdout?.replace(/\n$/, "");
  if (result.status !== 0 || !value) {
    throw new Stop(`Couldn't read Keychain item "${service}":\n${result.stderr || result.error || "it is empty"}`);
  }
  return value;
}

/** Reads the same Keychain items as db-deploy-prod.mjs. `host` can include a port. */
function readProductionDatabase() {
  const host = readKeychainItem(HOST_ITEM);
  if (host.includes("-pooler")) {
    throw new Stop(`"${HOST_ITEM}" is the pooled Neon host. Use the direct one, without "-pooler".`);
  }
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) {
    throw new Stop(`"${HOST_ITEM}" must be a host name only, not a URL.`);
  }
  return { host, role: DB_ROLE, name: DB_NAME, password: readKeychainItem(PASSWORD_ITEM) };
}

/** Escape sequences could hide text from the person reading the terminal. */
function withoutControlCharacters(text) {
  return text.replace(/[^\P{C}\n\t]/gu, "\uFFFD");
}

/**
 * Stops unless the file holds only SELECT and WITH statements. The read-only transaction is what blocks writes;
 * this keeps a file from ending that transaction, or from running a shell command through a psql backslash command.
 */
function requireOnlyQueries(path, sql) {
  if (/\\|\$[\w]*\$/.test(sql)) throw new Stop(`${path} has a backslash or a dollar quote. Nothing was run.`);
  const code = sql.replace(/--.*|\/\*[\s\S]*?\*\/|'[^']*'|"[^"]*"/g, " ");
  const statements = code.split(";").map((statement) => statement.trim()).filter(Boolean);
  if (statements.length === 0) throw new Stop(`${path} has no statements.`);
  const other = statements.find((statement) => !/^(select|with)\b/i.test(statement));
  if (other) {
    throw new Stop(`${path} may hold only SELECT and WITH statements, not "${other.split(/\s/)[0]}". Nothing was run.`);
  }
}

function readSqlFile(argument) {
  // pnpm runs scripts from the repo root; INIT_CWD is where the user typed the command.
  const path = resolve(process.env.INIT_CWD ?? process.cwd(), argument);
  let sql;
  try {
    sql = readFileSync(path, "utf8");
  } catch (error) {
    throw new Stop(`Couldn't read ${path}: ${error.code}`);
  }
  // The script opens its own read-only transaction, so blank out these lines in files also written for plain psql.
  sql = sql.replace(/^(\\pset pager off|BEGIN( TRANSACTION)? READ ONLY;|ROLLBACK;)$/gm, "");
  requireOnlyQueries(path, sql);
  return { path, sql };
}

function runReadOnly({ host, role, name, password }, sql) {
  const [hostname, port = "5432"] = host.split(":");
  const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith("PG"));
  return spawnSync(
    "psql",
    [
      "--no-psqlrc", "--no-password", "--quiet", "--pset=pager=off", "--set=ON_ERROR_STOP=1",
      "--command=BEGIN TRANSACTION READ ONLY",
      "--command=SET LOCAL statement_timeout = '5min'",
      "--file=-",
    ],
    {
      input: sql,
      encoding: "utf8",
      env: {
        ...Object.fromEntries(inherited),
        PGHOST: hostname,
        PGPORT: port,
        PGUSER: role,
        PGDATABASE: name,
        PGPASSWORD: password,
        PGSSLMODE: "require",
      },
    },
  );
}

function main() {
  if (!process.stdin.isTTY) throw new Stop("This reads production, so the maintainer runs it by hand in a terminal.");
  const paths = process.argv.slice(2);
  if (paths.length === 0) throw new Stop("Name at least one SQL file: pnpm db:check:prod <file.sql>...");
  if (spawnSync("psql", ["--version"]).status !== 0) throw new Stop("psql isn't installed. Run brew install libpq.");
  const files = paths.map(readSqlFile);

  const database = readProductionDatabase();
  console.log(`Host: ${database.host} (read-only)`);

  const time = new Date().toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "");
  for (const { path, sql } of files) {
    console.log(`\n--- ${path}\n`);
    const result = runReadOnly(database, sql);
    const output = withoutControlCharacters(result.stdout ?? "");
    process.stdout.write(output);
    if (result.status !== 0) {
      throw new Stop(`${path} failed. Its results weren't saved.\n${withoutControlCharacters(result.stderr || String(result.error))}`);
    }
    const saved = join(dirname(path), "data", `${basename(path, ".sql")}-${time}.out`);
    mkdirSync(dirname(saved), { recursive: true });
    writeFileSync(saved, output);
    console.log(`Saved to ${saved}`);
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Stop ? `\ndb:check:prod: ${error.message}` : error);
  process.exitCode = 1;
}
