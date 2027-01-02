import assert from "node:assert/strict";
import { test } from "node:test";

import { addedLines, checkFile, readTables } from "./check-for-update-locks.mjs";

const tables = readTables(`
model User {
  id      String   @id
  reports Report[]
}

model Report {
  id     String @id
  userId String
  user   User   @relation("Author", fields: [userId], references: [id], onDelete: Cascade)
  term   Term?  @relation(fields: [termId], references: [id])
}

model Term {
  id String @id

  @@map("terms")
}
`);

const problems = (source, file = "a.ts") => checkFile(file, source, tables).map((p) => `${p.line} ${p.message}`);
const query = (sql) => problems(`await tx.$queryRaw\`${sql}\`;`);
const UNREADABLE = "1 a lock whose strength or table this check can't work out";
const onUser = (line = 1) => `${line} FOR UPDATE on User, which a foreign key points at`;

test("reads which tables a foreign key points at, by database name", () => {
  assert.deepEqual([...tables.referenced].sort(), ["User", "terms"]);
  assert.deepEqual([...tables.all].sort(), ["Report", "User", "terms"]);
});

test("flags FOR UPDATE on a table that a foreign key points at", () => {
  assert.deepEqual(query('SELECT 1 FROM "User" WHERE id = ANY(${ids}) ORDER BY "id" FOR UPDATE'), [onUser()]);
  assert.deepEqual(query('SELECT 1\n FROM "User" AS u\n FOR\n UPDATE SKIP LOCKED'), [onUser(3)]);
  assert.deepEqual(query('WITH l AS (SELECT 1 FROM "User" FOR UPDATE) SELECT 1 FROM l'), [onUser()]);
  assert.deepEqual(query('select 1 from public."User" for update'), [onUser()]);
  assert.deepEqual(query("SELECT 1 FROM terms FOR UPDATE"), [
    "1 FOR UPDATE on terms, which a foreign key points at",
  ]);
  assert.deepEqual(problems('q("SELECT 1 FROM \\"User\\"\\nFOR UPDATE")'), [onUser()]);
});

test("is quiet on weaker locks and on tables nothing points at", () => {
  assert.deepEqual(query('SELECT 1 FROM "User" FOR NO KEY UPDATE'), []);
  assert.deepEqual(query('SELECT 1 FROM "User" FOR SHARE'), []);
  assert.deepEqual(query('SELECT 1 FROM "Report" WHERE id IN (SELECT id FROM "User") FOR UPDATE'), []);
});

test("reads joins and OF", () => {
  const join = 'SELECT 1 FROM "Report" r JOIN "User" u ON u.id = r."userId" FOR UPDATE';
  assert.deepEqual(query(join), [onUser()]);
  assert.deepEqual(query(`${join} OF u`), [onUser()]);
  assert.deepEqual(query(`${join} OF r`), []);
  assert.deepEqual(query(`${join} OF x`), [UNREADABLE]);
});

test("reports a lock it can't read", () => {
  assert.deepEqual(problems('const end = "FOR UPDATE";'), [UNREADABLE]);
  assert.deepEqual(query("SELECT 1 FROM ${table} FOR UPDATE"), [UNREADABLE]);
  assert.deepEqual(query('SELECT 1 FROM (SELECT 1 FROM "User") x FOR UPDATE'), [UNREADABLE]);
  assert.deepEqual(query('SELECT 1 FROM "Elsewhere" FOR UPDATE'), [UNREADABLE]);
  assert.deepEqual(query('SELECT 1 FROM "User" FOR ${strength}'), [UNREADABLE]);
  assert.deepEqual(query('SELECT 1 FROM "User" ${wait ? Prisma.sql`FOR UPDATE` : Prisma.empty}'), [UNREADABLE]);
});

test("reports a lock whose strength is decided elsewhere", () => {
  assert.deepEqual(problems('client.query(`SELECT 1 FROM "User" FOR ${s}`);'), [UNREADABLE]);
  assert.deepEqual(problems('const q = `SELECT 1 FROM "User" FOR ${s}`;'), [UNREADABLE]);
  assert.deepEqual(problems("tx.$queryRawUnsafe('SELECT 1 FROM \"User\" FOR ' + s);"), [UNREADABLE]);
  assert.deepEqual(problems("const q = 'SELECT 1 FROM \"User\" FOR NO KEY ' + s;"), [UNREADABLE]);
  assert.deepEqual(problems("tx.$queryRawUnsafe('select 1 from \"User\" ' + ('for update'));"), [onUser()]);
});

test("reads strings joined with +, and reports the pieces of a lock", () => {
  const user = `'SELECT 1 FROM "User" '`;
  assert.deepEqual(problems(`const q = ${user} +\n 'FOR ' + 'UPDATE';`), [onUser(2)]);
  assert.deepEqual(problems(`const q = 'SELECT 1 FROM "Report" ' + 'FOR ' + 'UPDATE';`), []);
  assert.deepEqual(problems(`const q = ${user} + 'FOR ' + s;`), [UNREADABLE]);
  assert.deepEqual(problems(`const q = 'SELECT 1 ' + 'FROM "User" FOR ' + s;`), [UNREADABLE]);
  assert.deepEqual(problems('const q = `select 1 from "User" for ${s}`;'), [UNREADABLE]);
  assert.deepEqual(problems('client.query({ text: `select 1 from users for ${s}` });'), [UNREADABLE]);
  assert.deepEqual(problems("q += ` FOR ${s}`;"), [UNREADABLE]);
  assert.deepEqual(problems("q += ' for update';"), [UNREADABLE]);
  assert.deepEqual(problems(`[${user}, 'for update'].join(' ');`), [UNREADABLE]);
  assert.deepEqual(problems(`tx.$queryRawUnsafe(${user} + (lock ? 'for update' : ''));`), [UNREADABLE]);
});

test("reads a string continued on the next line", () => {
  assert.deepEqual(problems(`tx.$queryRawUnsafe('SELECT 1 FROM "User" FOR \\\nUPDATE');`), [onUser()]);
});

test("reads past quoted text, and into a query held in a string", () => {
  assert.deepEqual(query(`SELECT 1 FROM "User" WHERE x <> '--' FOR UPDATE`), [onUser()]);
  assert.deepEqual(query(`SELECT 1 FROM "User" WHERE x <> '/*%' FOR UPDATE /* y */`), [onUser()]);
  assert.deepEqual(problems(`EXECUTE 'SELECT 1 FROM "User" FOR UPDATE';`, "migration.sql"), [onUser()]);
  assert.deepEqual(problems(`EXECUTE format('SELECT 1 FROM "User" FOR %s', s);`, "migration.sql"), [UNREADABLE]);
  assert.deepEqual(problems(`execute 'select 1 from "User" ' || 'for update';`, "migration.sql"), [UNREADABLE]);
  assert.deepEqual(problems("EXECUTE q || 'where id = 1 for update';", "migration.sql"), [UNREADABLE]);
  assert.deepEqual(problems("EXECUTE q || 'for ' || s;", "migration.sql"), [UNREADABLE]);
  assert.deepEqual(problems(`EXECUTE format('SELECT 1 FROM "User" FOR %1$s', s);`, "migration.sql"), [UNREADABLE]);
});

test("ignores comments and prose", () => {
  assert.deepEqual(problems('const a = `Select a committee from the list for ${name}`;'), []);
  assert.deepEqual(problems('// FOR UPDATE would deadlock\nconst a = "Waiting for update";'), []);
  assert.deepEqual(query('SELECT 1 FROM "User" -- not FOR UPDATE\n FOR NO KEY UPDATE'), []);
});

test("a reason allows only the statement it belongs to", () => {
  const lock = 'await tx.$queryRaw`SELECT 1 FROM "User" FOR UPDATE`;';
  assert.deepEqual(problems(`// for-update-ok: the row is deleted below\n${lock}`), []);
  assert.deepEqual(query('SELECT 1 FROM "User"\n-- for-update-ok: deleted below\nFOR UPDATE'), []);
  assert.deepEqual(problems(`// for-update-ok: deleted below\n${lock}\n${lock}`), [onUser(3)]);
  assert.deepEqual(problems(`${lock} // for-update-ok: deleted below\n${lock}`), [onUser(1), onUser(2)]);
  const method = (name) => `${name}: () => tx.$queryRaw\`SELECT 1 FROM "User" FOR UPDATE\`,`;
  assert.deepEqual(problems(`x = {\n// for-update-ok: deleted below\n${method("a")}\n${method("b")}\n};`), [
    onUser(4),
  ]);
  assert.deepEqual(problems(`// for-update-ok:\n${lock}`), [onUser(2)]);
  assert.deepEqual(problems(`/* for-update-ok: */\n${lock}`), [onUser(2)]);
});

test("checks migrations", () => {
  const sql = 'SELECT 1;\nPERFORM 1 FROM "User" FOR UPDATE;';
  assert.deepEqual(problems(sql, "migration.sql"), [onUser(2)]);
  assert.deepEqual(problems(`-- for-update-ok: deleted below\n${sql.split("\n")[1]}`, "migration.sql"), []);
});

test("matches a reason in a migration to its own statement", () => {
  const lock = 'PERFORM 1 FROM "User" FOR UPDATE';
  const found = (sql) => problems(sql, "migration.sql");
  assert.deepEqual(found(`-- for-update-ok: deleted below; nothing refers to it\n${lock};`), []);
  assert.deepEqual(found(`-- for-update-ok: deleted below\nPERFORM 1 FROM "User" WHERE x = ';' FOR UPDATE;`), []);
  assert.deepEqual(found(`${lock} -- for-update-ok: deleted below\n;`), []);
  assert.deepEqual(found(`${lock}; -- for-update-ok: deleted below\n${lock};`), [onUser(1), onUser(2)]);
});

test("a reason above a statement covers it when it holds one lock", () => {
  const lock = 'tx.$queryRaw`SELECT 1 FROM "User" FOR UPDATE`';
  const reason = "// for-update-ok: deleted below";
  assert.deepEqual(problems(`${reason}\nawait prisma.$transaction((tx) => ${lock});`), []);
  assert.deepEqual(problems(`${reason}\nawait prisma.$transaction([${lock}, del]);`), []);
  assert.deepEqual(problems(`${reason}\nawait run([{ work: (tx) => ${lock} }]);`), []);
  assert.deepEqual(problems(`${reason}\nx = a ? ${lock} : ${lock};`), [onUser(2), onUser(2)]);
  assert.deepEqual(problems(`x = a\n ? ${reason}\n ${lock}\n : ${reason}\n ${lock};`), []);
  assert.deepEqual(problems(`${reason}\nawait prisma.$transaction([${lock}, ${lock}]);`), [onUser(2), onUser(2)]);
  assert.deepEqual(problems(`run(\n${reason}\n${lock},\n${lock},\n);`), [onUser(4)]);
});

test("a reason covers one item of a list, or one callback", () => {
  const lock = 'tx.$queryRaw`SELECT 1 FROM "User" FOR UPDATE`';
  const reason = "// for-update-ok: deleted below";
  assert.deepEqual(problems(`Promise.all([\n${reason}\n${lock},\n${lock},\n]);`), [onUser(4)]);
  assert.deepEqual(problems(`run(\n${reason}\n() => ${lock},\n() => ${lock},\n);`), [onUser(4)]);
  assert.deepEqual(problems(`${reason}\nawait tx.$queryRawUnsafe('SELECT 1 FROM "User" ' + 'FOR UPDATE');`), []);
});

test("counts only added lines", () => {
  const source = 'q`SELECT 1 FROM "User" FOR UPDATE`;\nq`SELECT 1 FROM "User" FOR UPDATE`;';
  const diff = [
    "diff --git a/x y.ts b/x y.ts",
    "--- a/x y.ts",
    "+++ b/x y.ts\t",
    "@@ -1,2 +2 @@ q",
    "--- a/old",
    "-old",
    "\\ No newline at end of file",
    "+++ b/not-a-file",
    "@@ -9 +8,0 @@",
    "-gone",
  ].join("\n");
  const added = addedLines(diff);
  assert.deepEqual([...added].map(([file, lines]) => [file, [...lines]]), [["x y.ts", [2]]]);
  const found = checkFile("a.ts", source, tables, (line) => added.get("x y.ts").has(line));
  assert.deepEqual(found.map((p) => p.line), [2]);
});

test("counts a lock as added when its table changes, but not its condition", () => {
  const source = 'q`SELECT 1\n FROM "User"\n WHERE id = 1\n FOR UPDATE`;';
  const linesFound = (added) => checkFile("a.ts", source, tables, (line) => line === added).length;
  assert.deepEqual([1, 2, 3, 4].map(linesFound), [0, 1, 0, 1]);

  const unreadable = 'q`SELECT 1\n FROM ${table}\n FOR UPDATE\n OF u`;';
  const linesUnreadable = (added) => checkFile("a.ts", unreadable, tables, (line) => line === added).length;
  assert.deepEqual([1, 2, 3, 4].map(linesUnreadable), [0, 1, 1, 1]);
});
