import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const LOCAL = "postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:${POSTGRES_PORT}/${POSTGRES_DB}";
const SECRET = "made-up-secret";

/** A copy of the scripts in an empty workspace, with stubs that log their calls in place of Docker, pnpm and Prisma. */
function workspace(t, envLines, { downStatus = 0, volume = "removable", prismaStatus = 0 } = {}) {
  const root = mkdtempSync(join(tmpdir(), "db-migrate-local-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  const prismaBin = join(root, "apps/frontend/node_modules/.bin");
  const log = join(root, "calls.log");
  const volumeFile = join(root, "volume");
  for (const dir of [bin, prismaBin, join(root, "scripts")]) mkdirSync(dir, { recursive: true });
  for (const name of ["db-migrate-local.mjs", "setup-dev-db.sh"]) cpSync(join(SCRIPTS, name), join(root, "scripts", name));
  if (volume !== "none") writeFileSync(volumeFile, "");
  if (envLines) writeFileSync(join(root, "apps/frontend/.env"), envLines.join("\n"));

  const stub = (path, body) => {
    writeFileSync(path, `#!/bin/bash\n${body}\n`);
    chmodSync(path, 0o755);
  };
  stub(join(prismaBin, "prisma"), `echo "prisma $* $POSTGRES_PRISMA_URL" >> "${log}"\nexit ${prismaStatus}`);
  stub(join(bin, "pnpm"), `echo "pnpm $*" >> "${log}"`);
  stub(
    join(bin, "docker"),
    `echo "docker $*" >> "${log}"
case "$*" in
  "volume inspect"*) [[ -e "${volumeFile}" ]] ;;
  "container inspect"*) exit 1 ;;
  *" down"*)
    [[ "$*" == *"-v" && ${volume} == removable ]] && rm -f "${volumeFile}"
    exit ${downStatus} ;;
esac`,
  );

  const run = (command, args, env = {}) => {
    const base = { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: root };
    const result = spawnSync(command, args, { env: { ...base, ...env }, encoding: "utf8", input: "\n" });
    return {
      status: result.status,
      output: result.stdout + result.stderr,
      calls: existsSync(log) ? readFileSync(log, "utf8") : "",
    };
  };
  return {
    migrate: (env, ...args) => run(process.execPath, [join(root, "scripts/db-migrate-local.mjs"), ...args], env),
    setup: (env, ...args) => run("/bin/bash", [join(root, "scripts/setup-dev-db.sh"), ...args], env),
  };
}

const envFile = (url, extra = []) => [
  "POSTGRES_USER=dev",
  `POSTGRES_PASSWORD=${SECRET}`,
  "POSTGRES_DB=devdb",
  "POSTGRES_PORT=5433",
  `POSTGRES_PRISMA_URL="${url}"`,
  ...extra,
];

const accepted = {
  "references to other variables": [LOCAL, `postgresql://dev:${SECRET}@localhost:5433/devdb`],
  "127.0.0.1": ["postgres://dev:x@127.0.0.1:5433/devdb", "postgres://dev:x@127.0.0.1:5433/devdb"],
  "a literal ${...} in the password, encoded so Prisma can't expand it": [
    "postgresql://dev:a\\${POSTGRES_USER}$b@localhost:5433/devdb",
    "postgresql://dev:a%24%7BPOSTGRES_USER%7D$b@localhost:5433/devdb",
  ],
  "a literal ${...} after the `?`, encoded so Prisma can't expand it": [
    "postgresql://dev:x@localhost:5433/devdb?application_name=\\${POSTGRES_USER}",
    "postgresql://dev:x@localhost:5433/devdb?application_name=%24{POSTGRES_USER}",
  ],
  "a $ in the database name, unchanged": [
    "postgresql://dev:x@localhost:5433/dev$db",
    "postgresql://dev:x@localhost:5433/dev$db",
  ],
};
for (const [name, [url, expected]] of Object.entries(accepted)) {
  test(`migrates with ${name}`, (t) => {
    const result = workspace(t, envFile(url)).migrate();
    assert.equal(result.status, 0, result.output);
    assert.equal(result.calls, `prisma migrate dev ${expected}\n`);
    assert.ok(!result.output.includes(SECRET));
  });
}

const refused = {
  "a remote host": [`postgresql://dev:${SECRET}@db.example.com:5433/devdb`, /points at db\.example\.com/],
  "a remote host behind a reference": [
    `postgresql://dev:${SECRET}@\${POSTGRES_HOST}:5433/devdb`,
    /points at db\.example\.com/,
    ["POSTGRES_HOST=db.example.com"],
  ],
  "a remote host behind two references": [
    "${REMOTE_URL}",
    /points at db\.example\.com/,
    ["REMOTE_URL=postgresql://dev:${POSTGRES_PASSWORD}@${POSTGRES_HOST}:5433/devdb", "POSTGRES_HOST=db.example.com"],
  ],
  "a host that starts with localhost": [`postgresql://dev:${SECRET}@localhost.example.com:5433/devdb`, /localhost\.example/],
  "several hosts": [`postgresql://dev:${SECRET}@localhost,db.example.com:5433/devdb`, /points at localhost,db/],
  "localhost only in the user name": [`postgresql://localhost:5433@db.example.com:5433/devdb`, /points at db\.example/],
  "a host parameter": [`${LOCAL}?host=db.example.com`, /after the `\?`/],
  "an encoded host parameter": [`${LOCAL}?h%6Fst=db.example.com`, /after the `\?`/],
  "another local port": [`postgresql://dev:${SECRET}@localhost:6543/devdb`, /port isn't POSTGRES_PORT/],
  "no port, when POSTGRES_PORT isn't 5432": [`postgresql://dev:${SECRET}@localhost/devdb`, /port isn't POSTGRES_PORT/],
  "a URL that doesn't parse": [`postgresql://dev:${SECRET}/x@localhost:5433/devdb`, /isn't a valid URL/],
  "a URL that isn't Postgres": [`prisma://localhost:5433/?api_key=${SECRET}`, /isn't a Postgres URL/],
  "a reference to itself": ["${POSTGRES_PRISMA_URL}", /refers to itself/],
  "no URL": ["", /isn't set/],
};
for (const [name, [url, message, extra]] of Object.entries(refused)) {
  test(`refuses ${name}`, (t) => {
    const result = workspace(t, envFile(url, extra)).migrate();
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, message);
    assert.equal(result.calls, "");
    assert.ok(!result.output.includes(SECRET), "printed the password");
  });
}

test("never prints a piece of a password that holds an unencoded @ and /", (t) => {
  const result = workspace(t, envFile(`postgresql://dev:ab@${SECRET}/yz@localhost:5433/devdb`)).migrate();
  assert.equal(result.status, 1);
  assert.match(result.output, /more than one `@`/);
  assert.equal(result.calls, "");
  assert.ok(!result.output.includes(SECRET), "printed the password");
});

test("reads a URL that follows a pasted line or a multi-line value", (t) => {
  for (const before of ["postgresql://dev:x@db.example.com/devdb", 'KEY="first\nlast"']) {
    const result = workspace(t, [before, ...envFile(LOCAL).reverse()]).migrate();
    assert.equal(result.calls, `prisma migrate dev postgresql://dev:${SECRET}@localhost:5433/devdb\n`, result.output);
  }
});

test("a failed migration fails the command", (t) => {
  assert.equal(workspace(t, envFile(LOCAL), { prismaStatus: 3 }).migrate().status, 3);
});

test("a remote URL in the shell is refused, because Prisma prefers it to the .env", (t) => {
  const url = `postgresql://dev:${SECRET}@db.example.com:5433/devdb`;
  const result = workspace(t, envFile(LOCAL)).migrate({ POSTGRES_PRISMA_URL: url });
  assert.equal(result.status, 1);
  assert.match(result.output, /points at db\.example\.com/);
  assert.equal(result.calls, "");
});

test("refuses without a .env or a POSTGRES_PORT", (t) => {
  const url = "postgresql://dev:x@localhost:5432/devdb";
  assert.match(workspace(t, null).migrate().output, /POSTGRES_PRISMA_URL isn't set/);
  assert.match(workspace(t, null).migrate({ POSTGRES_PRISMA_URL: url }).output, /POSTGRES_PORT.*isn't set/);
});

test("--check never runs Prisma", (t) => {
  const result = workspace(t, envFile(LOCAL)).migrate({}, "--check");
  assert.equal(result.status, 0, result.output);
  assert.equal(result.calls, "");
});

test("setup stops at a remote database before it touches a container or volume", (t) => {
  const url = `postgresql://dev:${SECRET}@db.example.com:5433/devdb`;
  const result = workspace(t, envFile(url)).setup({}, "--fresh");
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /points at db\.example\.com/);
  assert.equal(result.calls, "docker info\n");
  assert.ok(!result.output.includes(SECRET), "printed the password");
});

test("setup keeps existing data by default, waits on TCP, then migrates", (t) => {
  const result = workspace(t, envFile(LOCAL)).setup();
  assert.equal(result.status, 0, result.output);
  assert.match(result.calls, / down\n/);
  assert.match(result.calls, /pg_isready -h 127\.0\.0\.1 /);
  assert.match(result.calls, /pnpm db_migrate\n$/);
});

test("setup --fresh removes the volume", (t) => {
  const result = workspace(t, envFile(LOCAL)).setup({}, "--fresh");
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /volumes removed/);
});

for (const [name, options, args] of [
  ["docker compose down fails", { downStatus: 1 }, []],
  ["docker compose down -v fails", { downStatus: 1 }, ["--fresh"]],
  ["the volume survives down -v", { volume: "in-use" }, ["--fresh"]],
]) {
  test(`setup stops when ${name}`, (t) => {
    const result = workspace(t, envFile(LOCAL), options).setup({}, ...args);
    assert.equal(result.status, 1, result.output);
    assert.doesNotMatch(result.output, /Containers stopped/);
    assert.doesNotMatch(result.calls, / up -d|db_migrate/);
  });
}
