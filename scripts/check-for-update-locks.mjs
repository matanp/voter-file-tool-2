#!/usr/bin/env node
/**
 * Fails when a change adds a `FOR UPDATE` lock on a table that a foreign key points at.
 *
 *   pnpm check:locks [base] [head]     # default: origin/main, HEAD
 *
 * Inserting a row takes a shared lock on each row it refers to. FOR UPDATE blocks that lock, so two
 * transactions can deadlock; FOR NO KEY UPDATE doesn't, and still keeps other writers out.
 * FOR UPDATE is right when the transaction deletes the row or changes its key. Say so in a comment
 * above the statement or inside the query: `for-update-ok: <reason>`. A statement with several locks
 * needs one directly above each lock's own part.
 *
 * It compares commits, so commit first. A lock counts when the change adds its FOR UPDATE or the
 * tables it reads from, so a new foreign key to a table that is already locked isn't noticed. A lock
 * it can't work out is reported too. Strings joined with + are read as one; SQL put together across
 * variables or functions isn't followed, so there only a piece that looks like a lock is noticed.
 */

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// The root package doesn't depend on typescript, so use the frontend's copy.
const ts = createRequire(join(ROOT, "apps", "frontend", "package.json"))("typescript");

const SCHEMA = "apps/frontend/prisma/schema.prisma";
const CHECKED_FILE = /\.([cm]?[jt]sx?|sql)$/;
const TEST_FILE = /(^|\/)__(tests|mocks)__\/|\.test\.[^/]+$/;
const ALLOWED = /for-update-ok:[ \t]*[^\s*]/;
const SQL_CALL = /sql|raw|query$/i;
/** Stands in for `${...}`, so a value can't be read as SQL. */
const VALUE = "\u0001";

const OF_TABLES = /^\s+OF\s+("?\w+"?(?:\s*,\s*"?\w+"?)*)/i;
const QUOTED_OR_COMMENT = /'[^'\n]*'|--[^\n]*|\/\*[\s\S]*?\*\//g;

const blank = (text) => text.replace(/[^\n]/g, " ");

/** The tables that a foreign key points at, and every table, by database name. */
export function readTables(schema) {
  const models = new Map();
  for (const [, name, body] of schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    models.set(name, { body, table: body.match(/^\s*@@map\("([^"]+)"\)/m)?.[1] ?? name });
  }
  const referenced = new Set();
  for (const { body } of models.values()) {
    for (const [, type] of body.matchAll(/^\s*\w+\s+(\w+)\??\s+@relation\([^\n]*\bfields:/gm)) {
      referenced.add(models.get(type)?.table ?? type);
    }
  }
  return { all: new Set([...models.values()].map((model) => model.table)), referenced };
}

/**
 * The tables locked by the FOR UPDATE at `at`, undefined if they can't be read, and where the query
 * names them.
 * `sql` has its comments, strings and values blanked out.
 */
function lockedTables(sql, at, end) {
  let start = at;
  for (let depth = 0; start > 0; start--) {
    const char = sql[start - 1];
    if (char === ")") depth++;
    else if (char === "(" && depth-- === 0) break;
    else if (char === ";" && depth === 0) break;
  }
  let select = sql.slice(start, at);
  // Innermost first, until only this query's own level is left.
  for (let before; before !== select; ) {
    before = select;
    select = select.replace(/\([^()]*\)/g, (group) => VALUE + blank(group.slice(1)));
  }

  const from = select.match(/(?<!\bDISTINCT\s+)\bFROM\b([\s\S]*)/i);
  if (!from) return {};
  // `\s?`: an escaped quote in a string literal reaches here as a space and a quote.
  const clause = from[1].split(/\b(?:WHERE|GROUP|HAVING|WINDOW|ORDER|LIMIT|OFFSET|FETCH|FOR)\b/i)[0];
  const namedAt = start + from.index;
  const named = [namedAt, namedAt + "FROM".length + clause.trimEnd().length];
  const items = clause
    .split(/,|\b(?:(?:NATURAL|INNER|CROSS|LEFT|RIGHT|FULL|OUTER)\s+)*JOIN\b/i)
    .map((item) =>
      item.match(
        /^\s*(?:ONLY\s+)?(?:"?\w+"?\s*\.\s*)?("?)(\w+)\s?\1(?:\s+(?:AS\s+)?(?!ON\b|USING\b)"?(\w+)"?)?(?=\s|$)/i,
      ),
    );
  if (items.some((item) => !item)) return { named };
  // Postgres lowercases a name written without quotes.
  let tables = items.map(([, quote, name, alias]) => {
    const table = quote ? name : name.toLowerCase();
    return { table, alias: alias ?? table };
  });

  const of = sql.slice(end).match(OF_TABLES);
  if (of) {
    const names = of[1].split(",").map((name) => name.trim().replaceAll('"', "").toLowerCase());
    tables = tables.filter(({ alias }) => names.includes(alias.toLowerCase()));
    if (tables.length !== names.length) return { named };
  }
  return { tables: tables.map(({ table }) => table), named };
}

/**
 * Every FOR UPDATE in one piece of SQL: where it is, and which tables it locks.
 * @param isSql whether the text is known to be SQL; other text might be prose
 * @param isSqlFile whether the strings in it are SQL too, as a migration runs them with EXECUTE
 */
function locksIn(text, isSql, isSqlFile = false) {
  const locks = [];
  const sql = text.replace(QUOTED_OR_COMMENT, (match, offset) => {
    if (!match.startsWith("'")) return blank(match);
    // format() fills in %s and %1$s.
    const inner = match.slice(1, -1).replace(/%(?:\d+\$)?[sIL]/g, (value) => VALUE + blank(value.slice(1)));
    const shift = (at) => offset + 1 + at;
    for (const lock of locksIn(inner, isSqlFile || (isSql && /\bselect\b/i.test(inner)))) {
      locks.push({ ...lock, at: shift(lock.at), end: shift(lock.end), named: lock.named?.map(shift) });
    }
    return VALUE + blank(match.slice(1));
  });
  const add = (match, read) => {
    const end = match.index + match[0].length;
    const of = sql.slice(end).match(OF_TABLES)?.[0].length ?? 0;
    locks.push({ at: match.index, end: end + of, ...(read && lockedTables(sql, match.index, end)) });
  };

  // In text that might be prose, lowercase counts only beside a SELECT or at the start of a piece.
  const anyCase = isSql || /\bselect\b|^\s*for\s+update\b/i.test(sql);
  for (const match of sql.matchAll(anyCase ? /\bFOR\s+UPDATE\b/gi : /\bFOR\s+UPDATE\b/g)) add(match, true);

  // `FOR ${strength}` or `"... FOR " + strength`: the kind of lock is decided elsewhere.
  const undecided = `\\bFOR(?:\\s+NO\\s+KEY)?(?:\\s*${VALUE}|\\s*$)`;
  const namesTable = /\bfrom\s+(?:\w+\s*\.\s*)?"/i.test(sql);
  if (isSql || namesTable) {
    for (const match of sql.matchAll(new RegExp(undecided, "gi"))) add(match, false);
  } else if (/\bselect\b[\s\S]*\bfrom\b/i.test(sql)) {
    for (const match of sql.matchAll(new RegExp(undecided, "g"))) add(match, false);
  } else {
    const match = sql.match(new RegExp(`^\\s*${undecided}`));
    if (match) add(match, false);
  }
  return locks;
}

const isJoin = (node) =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;

/** Whether a string is SQL, going by the tag or function it is given to. */
function isGivenToSql(node) {
  let { parent } = node;
  while (
    ts.isBinaryExpression(parent) ||
    ts.isParenthesizedExpression(parent) ||
    ts.isConditionalExpression(parent) ||
    ts.isTemplateSpan(parent) ||
    ts.isTemplateExpression(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isObjectLiteralExpression(parent)
  ) {
    parent = parent.parent;
  }
  if (ts.isTaggedTemplateExpression(parent)) return SQL_CALL.test(parent.tag.getText());
  return ts.isCallExpression(parent) && SQL_CALL.test(parent.expression.getText());
}

/**
 * The code whose `for-update-ok` applies to a lock at `node`, with the comments above it: as much of
 * its statement as holds no other lock.
 */
function reasonScope(source, node, lockNodes) {
  const isWhole = (owner) => ts.isStatement(owner) || ts.isClassElement(owner);
  const holdsOthers = (owner) =>
    lockNodes.some((other) => other !== node && other.pos >= owner.pos && other.end <= owner.end);
  let owner = node;
  while (owner.parent && !isWhole(owner) && !holdsOthers(owner.parent)) owner = owner.parent;
  const start = owner.getFullStart();
  const lineEnd = source.indexOf("\n", start);
  // A comment on the line where the code before this one ends belongs to that code, unless that line
  // only opens this one.
  const opens = start === 0 || "?:([{".includes(source[start - 1]);
  const skip = !opens && lineEnd !== -1 && lineEnd < owner.getStart();
  return source.slice(skip ? lineEnd : start, node.end);
}

/** Locks in a TypeScript or JavaScript file, each with the text a `for-update-ok` can be in. */
function locksInCode(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const locks = [];

  /**
   * Adds a string expression's text to `text`, and where each character is in the file to `offsets`.
   * What isn't a string becomes a VALUE, and is searched by itself.
   */
  const read = (node, piece) => {
    const push = (text, at) => {
      for (let i = 0; i < text.length; i++) piece.offsets.push(at + i);
      piece.text += text;
    };
    const pushSource = (from, to) =>
      push(source.slice(from, to).replace(/\\\n/g, " \n").replace(/\\[nrt]/g, "  ").replace(/\\(["'`])/g, " $1"), from);
    if (ts.isParenthesizedExpression(node)) {
      read(node.expression, piece);
    } else if (isJoin(node)) {
      read(node.left, piece);
      read(node.right, piece);
    } else if (ts.isStringLiteralLike(node)) {
      pushSource(node.getStart() + 1, node.end - 1);
    } else if (ts.isTemplateExpression(node)) {
      pushSource(node.getStart() + 1, node.head.end - 2);
      for (const { expression, literal } of node.templateSpans) {
        push(VALUE, expression.getStart());
        visit(expression);
        pushSource(literal.getStart() + 1, literal.end - (ts.isTemplateTail(literal) ? 1 : 2));
      }
    } else {
      push(VALUE, node.getStart());
      visit(node);
    }
  };

  function visit(node) {
    if (!isJoin(node) && !ts.isStringLiteralLike(node) && !ts.isTemplateExpression(node)) {
      ts.forEachChild(node, visit);
      return;
    }
    const piece = { text: "", offsets: [] };
    read(node, piece);
    const range = ([from, to]) => [piece.offsets[from], piece.offsets[to - 1] + 1];
    for (const lock of locksIn(piece.text, isGivenToSql(node))) {
      const [at, end] = range([lock.at, lock.end]);
      const named = lock.named && range(lock.named);
      locks.push({ at, end, tables: lock.tables, named, node });
    }
  }
  visit(tree);
  const lockNodes = [...new Set(locks.map((lock) => lock.node))];
  return locks.map((lock) => ({ ...lock, context: reasonScope(source, lock.node, lockNodes) }));
}

function locksInSqlFile(source) {
  const code = source.replace(QUOTED_OR_COMMENT, blank);
  return locksIn(source, true, true).map((lock) => {
    const start = code.lastIndexOf(";", lock.at) + 1;
    const next = code.indexOf(";", lock.end);
    const context = source.slice(start, next === -1 ? undefined : next);
    // A comment on the line where the statement before ends belongs to that statement.
    const lineEnd = context.indexOf("\n");
    const skip = start > 0 && lineEnd !== -1 && code.slice(start, start + lineEnd).trim() === "";
    return { ...lock, context: skip ? context.slice(lineEnd) : context };
  });
}

/**
 * The problems in one file.
 * @param isAdded whether the change added this line, counted from 1
 */
export function checkFile(file, source, tables, isAdded = () => true) {
  const problems = [];
  const lineAt = (offset) => source.slice(0, offset).split("\n").length;
  const locks = file.endsWith(".sql") ? locksInSqlFile(source) : locksInCode(file, source);
  const isAnyAdded = ([from, to]) => {
    for (let line = lineAt(from); line <= lineAt(to); line++) if (isAdded(line)) return true;
    return false;
  };
  for (const { at, end, tables: locked, named, context } of locks) {
    const line = lineAt(at);
    if (!isAnyAdded([at, end]) && !(named && isAnyAdded(named))) continue;
    if (ALLOWED.test(context)) continue;

    const pointedAt = locked?.filter((table) => tables.referenced.has(table)) ?? [];
    if (pointedAt.length > 0) {
      problems.push({ file, line, message: `FOR UPDATE on ${pointedAt.join(", ")}, which a foreign key points at` });
    } else if (!locked || locked.some((table) => !tables.all.has(table))) {
      problems.push({ file, line, message: "a lock whose strength or table this check can't work out" });
    }
  }
  return problems;
}

/** The line numbers a `git diff -U0` adds, by file. */
export function addedLines(diff) {
  const added = new Map();
  let lines;
  let skip = 0;
  for (const text of diff.split("\n")) {
    if (skip > 0) {
      // "\ No newline at end of file" isn't counted in the hunk's header.
      if (!text.startsWith("\\")) skip--;
      continue;
    }
    const hunk = text.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
      const first = Number(hunk[2]);
      const count = Number(hunk[3] ?? 1);
      for (let line = first; line < first + count; line++) lines.add(line);
      skip = Number(hunk[1] ?? 1) + count;
    } else if (text.startsWith("+++ b/")) {
      lines = new Set();
      // Git ends a name that has a space in it with a tab.
      added.set(text.slice("+++ b/".length).replace(/\t$/, ""), lines);
    }
  }
  return added;
}

function git(...args) {
  return execFileSync("git", ["-C", ROOT, ...args], { encoding: "utf8", maxBuffer: 1 << 30 });
}

function main([base = "origin/main", head = "HEAD"]) {
  const fork = git("merge-base", base, head).trim();
  const diff = git(
    ...["-c", "core.quotePath=false", "diff", "-U0", "-M", "--no-color", "--no-ext-diff"],
    ...["--src-prefix=a/", "--dst-prefix=b/", fork, head, "--", "apps", "packages"],
  );
  const tables = readTables(git("show", `${head}:${SCHEMA}`));
  const problems = [];
  let checked = 0;
  for (const [file, lines] of addedLines(diff)) {
    if (!CHECKED_FILE.test(file) || TEST_FILE.test(file) || lines.size === 0) continue;
    checked++;
    const source = git("show", `${head}:${file}`);
    problems.push(...checkFile(file, source, tables, (line) => lines.has(line)));
  }

  if (problems.length === 0) {
    console.log(`Lock check passed: ${checked} changed files.`);
    return;
  }
  console.error("Lock check failed.\n");
  for (const { file, line, message } of problems) console.error(`- ${file}:${line} ${message}`);
  console.error(
    "\nFOR UPDATE blocks inserts that refer to the locked row, which can deadlock. Use FOR NO KEY UPDATE.\n" +
      "If the transaction deletes the row or changes its key, or the lock is safe for another reason,\n" +
      "say why in a comment above the statement: for-update-ok: <reason>\n" +
      "If the statement has several locks, put one directly above each, or inside its query.",
  );
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
