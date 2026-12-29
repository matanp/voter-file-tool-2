// Runs `prisma migrate dev` on the local Docker database, and refuses any other one: `pnpm db_migrate` in apps/frontend.
// With --check it only checks the address. Errors name the host at most, because the URL holds a password.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), "..", "apps", "frontend");
const PRISMA = join(FRONTEND, "node_modules", ".bin", "prisma");
const LOCAL_HOSTS = ["localhost", "127.0.0.1"];

class Refusal extends Error {}

/** Follows Prisma: the shell wins over the .env, and only `${NAME}` is expanded, not `$NAME`. */
function readVariable(name, file, seen = []) {
  if (seen.includes(name)) throw new Refusal(`${name} refers to itself in apps/frontend/.env.`);
  const value = process.env[name] ?? file[name] ?? "";
  return value.replace(/(\\?)\$\{(\w*)\}/g, (match, escaped, inner) =>
    escaped ? match.slice(1) : readVariable(inner, file, [...seen, name]),
  );
}

function readEnvFile() {
  const path = join(FRONTEND, ".env");
  if (!existsSync(path)) return {};
  // In some Node 22 releases, a line without `=`, such as a pasted URL, hides the variable after it. Lines with a quote
  // stay, because they can end a multi-line value.
  return parseEnv(readFileSync(path, "utf8").replace(/^[^=\n"'`]*$/gm, ""));
}

function localDatabaseUrl() {
  const file = readEnvFile();
  const value = readVariable("POSTGRES_PRISMA_URL", file);
  const expectedPort = readVariable("POSTGRES_PORT", file);
  if (!value) throw new Refusal("POSTGRES_PRISMA_URL isn't set in apps/frontend/.env.");
  if (!expectedPort) throw new Refusal("POSTGRES_PORT, the local database's port, isn't set in apps/frontend/.env.");

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Refusal("POSTGRES_PRISMA_URL isn't a valid URL.");
  }
  if (!["postgresql:", "postgres:"].includes(url.protocol)) {
    throw new Refusal("POSTGRES_PRISMA_URL isn't a Postgres URL.");
  }
  if (!LOCAL_HOSTS.includes(url.hostname.toLowerCase())) {
    // With an unencoded `@` and `/` in the password, the parsed host is a piece of the password.
    if (value.split("@").length > 2) {
      throw new Refusal(
        "POSTGRES_PRISMA_URL isn't local, or can't be read: it has more than one `@`. In a password, write `@` as %40 and `/` as %2F.",
      );
    }
    throw new Refusal(`POSTGRES_PRISMA_URL points at ${url.hostname || "no host"}, not at localhost or 127.0.0.1.`);
  }
  // Prisma connects to a `host` parameter instead of the host before the slash.
  if ([...url.searchParams.keys()].some((key) => /^(host|hostaddr|port)$/i.test(key))) {
    throw new Refusal("POSTGRES_PRISMA_URL sets a host or port after the `?`. Remove it.");
  }
  // Another local port can be a tunnel to a remote database.
  if (Number(url.port || 5432) !== Number(expectedPort)) {
    throw new Refusal("POSTGRES_PRISMA_URL is on localhost, but its port isn't POSTGRES_PORT.");
  }
  // Prisma would expand a remaining `${...}` again. A lone `$` stays, because Prisma doesn't decode the database name.
  return url.href.replaceAll("${", "%24{").replaceAll("$%7B", "%24%7B");
}

try {
  const url = localDatabaseUrl();
  if (!process.argv.includes("--check")) {
    if (!existsSync(PRISMA)) throw new Refusal("Prisma isn't installed here. Run pnpm install first.");
    // Passing the checked URL makes it the one Prisma uses, whatever its .env files say.
    const env = { ...process.env, POSTGRES_PRISMA_URL: url };
    const result = spawnSync(PRISMA, ["migrate", "dev"], { cwd: FRONTEND, stdio: "inherit", env });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  }
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  console.error(`db_migrate: ${error.message}\nIt only migrates the local Docker database. Nothing was changed.`);
  process.exitCode = 1;
}
