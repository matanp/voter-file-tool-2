// Prints the app's database URL, its port and its database name, one per line. Refuses a host that isn't this machine.
// Given another variable's name as a second argument, it does the same for that one, whose URL must name a Postgres schema
// (`?schema=`), and adds its user and schema. That URL is printed with no other options, because some can change who it
// connects as.
// Reads the .env files in the order `next start` does and never prints a value in an error.
// Uses only Node's standard library, so a backup can be restored when node_modules is missing or broken.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

const NAME = process.argv[3] ?? "POSTGRES_PRISMA_URL";
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

function fail(message) {
  console.error(message);
  process.exit(1);
}

const frontendDir = process.argv[2];
const fromFiles = {};
for (const name of [".env", ".env.production", ".env.local", ".env.production.local"]) {
  const file = join(frontendDir, name);
  if (existsSync(file)) Object.assign(fromFiles, parseEnv(readFileSync(file, "utf8")));
}

function expand(value, depth = 0) {
  if (depth > 10) fail(`${NAME} refers to itself in apps/frontend/.env.`);
  return value.replace(/(\\?)\$(?:\{(\w+)\}|([A-Za-z_]\w*))/g, (match, escaped, braced, bare) => {
    if (escaped) return match.slice(1);
    const key = braced ?? bare;
    return process.env[key] ?? expand(fromFiles[key] ?? "", depth + 1);
  });
}

const raw = process.env[NAME] || expand(fromFiles[NAME] ?? "");
if (!raw) fail(`${NAME} isn't set in apps/frontend/.env.`);

let url;
try {
  url = new URL(raw);
} catch {
  fail(`${NAME} isn't a valid database address.`);
}
if (!["postgresql:", "postgres:"].includes(url.protocol)) fail(`${NAME} isn't a Postgres address.`);
// Postgres clients let these parameters replace the host before the slash.
const hidesHost = [...url.searchParams.keys()].some((key) => /^host(addr)?$/i.test(key));
if (!LOCAL_HOSTS.includes(url.hostname.toLowerCase()) || hidesHost) {
  fail(`${NAME} points at a database that isn't on this computer. These scripts only work with a local one.`);
}
const database = decodeURIComponent(url.pathname.slice(1));
if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(database)) fail(`${NAME} has no database name, or an unusual one.`);

if (process.argv[3] === undefined) {
  console.log(raw);
  console.log(url.port || "5432");
  console.log(database);
} else {
  const plainName = /^[a-z_][a-z0-9_]*$/;
  const schema = url.searchParams.get("schema") ?? "";
  if (!plainName.test(url.username)) fail(`${NAME} has no user name, or an unusual one.`);
  if (!plainName.test(schema)) fail(`${NAME} has to end in ?schema= and the name of a Postgres schema.`);
  url.search = `?schema=${schema}`;
  console.log([url.href, url.port || "5432", database, url.username, schema].join("\n"));
}
