// Applies this checkout's pending Prisma migrations to the production database: `pnpm db:deploy:prod`.
// For the maintainer only, at a terminal. Setup and when to run it: docs/LOCAL_DEVELOPMENT.md.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FRONTEND = join(ROOT, "apps", "frontend");
const PRISMA = join(FRONTEND, "node_modules", ".bin", "prisma");
// Explicit, because Prisma prefers a stray apps/frontend/schema.prisma and the migrations folder beside it.
const SCHEMA_ARGS = ["--schema", "prisma/schema.prisma"];
const MIGRATIONS = "apps/frontend/prisma/migrations/";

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

class Stop extends Error {}

function git(...args) {
  const result = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Stop(`git ${args[0]} failed:\n${result.stderr ?? result.error}`);
  }
  return result.stdout.trim();
}

function migrationFolders(ref) {
  return git("ls-tree", "-d", "--name-only", ref, MIGRATIONS)
    .split("\n")
    .filter(Boolean)
    .map((path) => path.slice(MIGRATIONS.length));
}

function requireCommittedMigrations() {
  const changes = git("status", "--porcelain", "--untracked-files=all", "--", MIGRATIONS);
  if (changes) throw new Stop(`Uncommitted changes in ${MIGRATIONS}:\n${changes}`);
  // Prisma also reads folders `git status` doesn't show: empty ones, and ones hidden by an ignore rule.
  const committed = new Set(migrationFolders("HEAD"));
  const hidden = readdirSync(join(ROOT, MIGRATIONS), { withFileTypes: true })
    .filter((entry) => !entry.isFile() && !committed.has(entry.name))
    .map((entry) => entry.name);
  if (hidden.length > 0) {
    throw new Stop(`Uncommitted folders in ${MIGRATIONS}. Remove or commit them:\n${hidden.join("\n")}`);
  }
}

function requireMigrationsFromMain() {
  git("fetch", "origin", "main");
  const local = new Set(migrationFolders("HEAD"));
  const missing = migrationFolders("FETCH_HEAD").filter((name) => !local.has(name));
  if (missing.length > 0) {
    throw new Stop(`This checkout lacks migrations that are on origin/main. Update it first:\n${missing.join("\n")}`);
  }
}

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

/** The only place that knows where production credentials are stored. */
function readProductionDatabase() {
  const host = readKeychainItem(HOST_ITEM);
  if (host.includes("-pooler")) {
    throw new Stop(`"${HOST_ITEM}" is the pooled Neon host. Migrations need the direct one, without "-pooler".`);
  }
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) {
    throw new Stop(`"${HOST_ITEM}" must be a host name only, not a URL.`);
  }
  const password = encodeURIComponent(readKeychainItem(PASSWORD_ITEM));
  return { host, url: `postgresql://${DB_ROLE}:${password}@${host}/${DB_NAME}?sslmode=require` };
}

function prisma(url, args, options) {
  return spawnSync(PRISMA, args, {
    cwd: FRONTEND,
    encoding: "utf8",
    ...options,
    env: {
      ...process.env,
      // The process env wins over apps/frontend/.env.
      POSTGRES_PRISMA_URL: url,
      // Debug logging can print the URL.
      DEBUG: "",
      RUST_LOG: "",
      // The update check starts a background process that would inherit the URL.
      CHECKPOINT_DISABLE: "1",
    },
  });
}

/**
 * Names of the migrations `migrate deploy` would apply: those without a row, or with only rolled-back rows.
 * `migrate status` can't be used for this: it counts a rolled-back migration as applied, and hides a failed one
 * when another is pending. It also puts the URL in a process's arguments, which `db execute` doesn't.
 */
function readPendingMigrations(url) {
  const local = migrationFolders("HEAD").map((name) => `'${name.replaceAll("'", "''")}'`);
  // `db execute` returns no rows, so the result comes back as an error message.
  const sql = `
    DO $check$
    DECLARE failed text[]; missing text[]; pending text[] := ARRAY[${local.join(", ")}]::text[];
    BEGIN
      IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
        SELECT array_agg(migration_name) INTO failed FROM public._prisma_migrations
          WHERE finished_at IS NULL AND rolled_back_at IS NULL;
        SELECT array_agg(migration_name) INTO missing FROM public._prisma_migrations
          WHERE rolled_back_at IS NULL AND migration_name <> ALL (pending);
        pending := ARRAY(SELECT name FROM unnest(pending) AS name WHERE NOT EXISTS (
          SELECT FROM public._prisma_migrations WHERE migration_name = name AND rolled_back_at IS NULL));
      END IF;
      RAISE EXCEPTION 'db-deploy-prod:%', json_build_object('failed', failed, 'missing', missing, 'pending', pending);
    END $check$;`;
  const result = prisma(url, ["db", "execute", "--stdin", ...SCHEMA_ARGS], { input: sql });
  const report = result.stderr?.match(/db-deploy-prod:(\{.*\})/);
  if (!report) throw new Stop(`Couldn't read the migration history:\n${result.stderr || result.error}`);
  const { failed, missing, pending } = JSON.parse(report[1]);
  if (failed) throw new Stop(`Failed migration in the database: ${failed.join(", ")}`);
  if (missing) throw new Stop(`The database has migrations this checkout lacks: ${missing.join(", ")}`);
  return pending.sort();
}

/** Escape sequences could hide text from the person approving the migration. */
function withoutControlCharacters(text) {
  return text.replace(/[^\P{C}\n\t]/gu, "\uFFFD");
}

function printMigrationSql(name) {
  const sql = readFileSync(join(ROOT, MIGRATIONS, name, "migration.sql"), "utf8");
  console.log(`--- ${name}\n${withoutControlCharacters(sql).trimEnd()}\n`);
}

function ask(question) {
  return new Promise((resolve) => {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    prompt.on("close", () => resolve(""));
    prompt.question(question, (answer) => {
      resolve(answer);
      prompt.close();
    });
  });
}

async function main() {
  if (!process.stdin.isTTY) {
    throw new Stop("This migrates production, so the maintainer runs it by hand in a terminal.");
  }
  if (!existsSync(PRISMA)) throw new Stop("Prisma isn't installed here. Run pnpm install first.");

  requireMigrationsFromMain();
  requireCommittedMigrations();
  const commit = git("rev-parse", "HEAD");
  const branch = git("branch", "--show-current") || "(detached)";

  const { host, url } = readProductionDatabase();
  const subject = withoutControlCharacters(git("log", "-1", "--format=%h %s"));
  console.log(`Host:   ${host}\nBranch: ${branch}\nCommit: ${subject}\n`);

  const pending = readPendingMigrations(url);
  if (pending.length === 0) {
    console.log("Every migration in this checkout is already applied. Nothing to do.");
    return;
  }
  console.log(`Pending (${pending.length}):\n${pending.join("\n")}\n`);
  pending.forEach(printMigrationSql);

  if ((await ask(`Type "prod" to apply ${pending.length} migration(s) to production: `)) !== "prod") {
    throw new Stop("Cancelled. Nothing was applied.");
  }
  // Another session can switch branches in this checkout while the prompt is open.
  if (git("rev-parse", "HEAD") !== commit) throw new Stop("The checkout changed since the SQL was shown. Run it again.");
  requireCommittedMigrations();
  if (readPendingMigrations(url).join() !== pending.join()) {
    throw new Stop("The pending migrations changed since the SQL was shown. Run it again.");
  }

  console.log(`\nNeon restore point: ${new Date().toISOString()} (UTC)\n`);
  // Prisma's own connection check puts the URL in a process's arguments for a moment here.
  if (prisma(url, ["migrate", "deploy", ...SCHEMA_ARGS], { stdio: "inherit" }).status !== 0) {
    throw new Stop('prisma migrate deploy failed. See "If a deploy fails" in docs/LOCAL_DEVELOPMENT.md.');
  }
  const left = readPendingMigrations(url);
  if (left.length > 0) throw new Stop(`Still pending after the deploy:\n${left.join("\n")}`);
  console.log("\nEvery migration in this checkout is applied.");
}

main().catch((error) => {
  console.error(error instanceof Stop ? `\ndb:deploy:prod: ${error.message}` : error);
  process.exitCode = 1;
});
