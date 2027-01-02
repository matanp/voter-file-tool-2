// Prints what an open update touches, for `sync start`: node sync-report.mjs ROOT BEFORE TIP LEDGER
// BEFORE is this copy's commit from before the update, TIP the upstream commit being merged, and LEDGER the path of the
// list of this copy's own changes. It only reads. The headings are always all there, so "None." means it was checked.
// Uses only Node's standard library, because the packages may not match the code in the middle of an update.
import { execFileSync } from "node:child_process";

const [root, before, tip, ledgerPath] = process.argv.slice(2);

function git(...args) {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    maxBuffer: 1 << 30,
    stdio: ["ignore", "pipe", "inherit"],
  });
}
const byNul = (text) => text.split("\0").filter(Boolean);
const unique = (items) => [...new Set(items)];
const indent = (text, by) => text.replace(/^(?=.)/gm, " ".repeat(by));

const base = git("merge-base", before, tip).trim();

// Every path that differs from `base`, both names of a renamed file included.
function changesSinceBase(commit) {
  const fields = byNul(git("diff", "--name-status", "-M", "-z", base, commit));
  const paths = new Map(); // path -> { status, movedTo }
  while (fields.length > 0) {
    const status = fields.shift()[0];
    const path = fields.shift();
    if (status === "R" || status === "C") {
      const to = fields.shift();
      if (status === "R") paths.set(path, { status: "R", movedTo: to });
      paths.set(to, { status: "A" });
    } else {
      paths.set(path, { status });
    }
  }
  return paths;
}
const upstream = changesSinceBase(tip);
const own = changesSinceBase(before);

const stages = new Map(); // conflicted path -> "123", the sides that have it
for (const entry of byNul(git("ls-files", "-u", "-z"))) {
  const [info, path] = entry.split("\t");
  stages.set(path, (stages.get(path) ?? "") + info.split(" ")[2]);
}
const CONFLICT_KINDS = {
  123: "both changed it",
  23: "both added it",
  12: "changed here, deleted by upstream",
  13: "deleted here, changed by upstream",
};

// --- Upstream's changes ---

const TRAILER = /^(co-authored-by|signed-off-by|claude-session):/i;
const DEV_ONLY =
  /^(\.github|\.claude|docs|skills|user-stories|infrastructure)\/|^scripts\/(?!local|pnpm-|check-pnpm-)|\.mdx?$|\.test\.[jt]sx?$|(^|\/)__(tests|mocks)__\//;

const withoutTrailers = (text) =>
  text.split("\n").filter((line) => !TRAILER.test(line)).join("\n").trim();

// GitHub can be set to put only a PR's title in its merge commit. What it says is then in the PR's own commits.
function messagesOf(hash, title) {
  return git("log", "--no-merges", "--reverse", "-z", "--format=%s%x02%b", `${hash}^1..${hash}^2`)
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      const [subject, body] = entry.split("\x02");
      return [subject === title ? "" : subject, withoutTrailers(body)].filter(Boolean).join("\n\n");
    })
    .filter(Boolean)
    .join("\n\n");
}

const pulls = git(
  "log", "--first-parent", "--diff-merges=first-parent", "--no-renames", "--name-only", "-z",
  "--format=%x01%h%x02%s%x02%b%x02", `${before}..${tip}`,
)
  .split("\x01")
  .slice(1)
  .map((entry) => {
    const [hash, subject, rawBody, names] = entry.split("\x02");
    const files = byNul(names).map((name) => name.replace(/^\n/, "")).filter(Boolean);
    const body = withoutTrailers(rawBody);
    const merged = subject.match(/^Merge pull request #(\d+) /);
    const squashed = subject.match(/^(.*) \(#(\d+)\)$/);
    const devOnly = files.length > 0 && files.every((file) => DEV_ONLY.test(file));
    if (merged) {
      const [title, ...rest] = body.split("\n");
      return { name: `#${merged[1]}`, title: title || subject, body: rest.join("\n").trim() || messagesOf(hash, title), files, devOnly };
    }
    if (squashed) return { name: `#${squashed[2]}`, title: squashed[1], body, files, devOnly };
    return { name: hash, title: subject, body, files, devOnly };
  });

function changedBy(...paths) {
  const found = pulls.filter((pull) => pull.files.some((file) => paths.includes(file)));
  return found.length > 0
    ? found.map((pull) => `${pull.name} ${pull.title}`).join("; ")
    : "couldn't tell which change";
}

// Both names of a file that either side renamed.
function namesOf(path) {
  const names = [path];
  for (const side of [upstream, own]) {
    for (const [from, { movedTo }] of side) {
      if (movedTo === path) names.push(from);
      if (from === path && movedTo) names.push(movedTo);
    }
  }
  return unique(names);
}

const conflicts = [...stages].map(
  ([path, sides]) =>
    `- ${path}\n    ${CONFLICT_KINDS[sides] ?? "renamed or moved"}\n    upstream: ${changedBy(...namesOf(path))}`,
);
const inConflict = new Set([...stages.keys()].flatMap(namesOf));

const bothTouched = [...own.keys()].filter((path) => upstream.has(path));
const clean = bothTouched
  .filter((path) => !inConflict.has(path))
  .map((path) => {
    const movedTo = upstream.get(path).movedTo ?? own.get(path).movedTo;
    return `- ${path}${movedTo ? ` (now ${movedTo})` : ""}\n    upstream: ${changedBy(...namesOf(path))}`;
  });

// --- The ledger: one "## " heading per entry, each with a "Files:" line of paths or globs ---

function readLedger() {
  let text;
  try {
    text = execFileSync("git", ["-C", root, "show", `${before}:${ledgerPath}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
  const entries = [];
  let fenced = false;
  let listing = false; // in a Files: line that carries on
  for (const line of text.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const heading = line.match(/^## +(.*\S)/);
    if (heading) entries.push({ title: heading[1], patterns: [] });
    const files = line.match(/^\s*(?:[-*]\s+)?\**Files:\**(.*)$/i)?.[1];
    // An indented line carries on the one above. So does any line after a comma, or that is only a path.
    const item = line.replace(/^\s*[-*]\s+/, "");
    const more =
      listing && !heading && /\S/.test(line) &&
      (listing === "comma" || /^\s/.test(line) || /^`?[^\s`]*(\/|[^\s`]\.\w)[^\s`]*`?,?\s*$/.test(item));
    const paths = files ?? (more ? item : null);
    if (paths !== null && entries.length > 0) entries.at(-1).patterns.push(...splitFiles(paths));
    listing = paths !== null && (/,\s*$/.test(paths) ? "comma" : "indent");
  }
  return entries;
}

function splitFiles(text) {
  return text
    .split(",")
    .map((item) => item.replace(/`/g, "").trim().replace(/^\.\//, "").replace(/\/$/, ""))
    .filter(Boolean);
}

// Brackets are literal, because Next's folders have them: [id], (group). A folder matches everything in it.
function matcher(pattern) {
  const source = pattern
    .split(/(\*\*\/|\*\*|\*|\?)/)
    .map((part) => {
      if (part === "**/") return "(?:.*/)?";
      if (part === "**") return ".*";
      if (part === "*") return "[^/]*";
      if (part === "?") return "[^/]";
      return part.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  const regex = new RegExp(`^${source}(?:/.*)?$`);
  return (path) => regex.test(path);
}

const ledger = readLedger();
const touched = [...upstream.keys()].map((path) => ({ path, names: namesOf(path) }));
const known = unique([
  ...upstream.keys(),
  ...[base, before].flatMap((commit) => byNul(git("ls-tree", "-r", "--name-only", "-z", commit))),
]);
const movedHere = (path) => (own.get(path)?.movedTo ? ` (here ${own.get(path).movedTo})` : "");
const hits = (ledger ?? []).flatMap(({ title, patterns }) => {
  const matchers = patterns.map(matcher);
  const files = touched
    .filter(({ names }) => names.some((name) => matchers.some((matches) => matches(name))))
    .map(({ path }) => path);
  // A missing line, or a path that names nothing, errs toward asking.
  const unclear =
    patterns.length === 0
      ? "it has no Files: line"
      : patterns
          .filter((_, i) => !known.some(matchers[i]))
          .map((pattern) => `its Files: line has "${pattern}", which isn't in this copy`)[0];
  const listed = unique([...files, ...(unclear ? bothTouched : [])]);
  if (listed.length === 0) return [];
  const why = unclear ? `\n    (${unclear}, so every file changed on both sides is listed)` : "";
  const lines = listed.map((path) => `    ${path}${movedHere(path)}: ${inConflict.has(path) ? "conflict" : "merged cleanly"}`);
  return [`- ${title}${why}\n${lines.join("\n")}`];
});

// --- Everything else ---

const added = [...upstream].filter(([, { status }]) => status === "A").map(([path]) => path);
const migrations = unique(
  added.flatMap((path) => {
    const match = path.match(/^(apps\/frontend|packages\/extensions)\/prisma\/migrations\/([^/]+)\//);
    return match ? [`- ${match[2]}${match[1].startsWith("packages") ? " (extensions)" : ""}`] : [];
  }),
);

const scriptCommits = git(
  "log", "--no-merges", "-z", "--format=%h %s%x02%b", `${before}..${tip}`, "--", "scripts/local",
)
  .split("\0")
  .filter(Boolean)
  .map((entry) => {
    const [subject, rawBody = ""] = entry.split("\x02");
    const body = withoutTrailers(rawBody);
    return `- ${subject}${body ? `\n${indent(body, 4)}` : ""}`;
  });

// Claude Code loads these without being asked, also from a folder further down once it works there.
const AUTO_LOADED =
  /(^|\/)(CLAUDE|CLAUDE\.local|AGENTS)\.md$|(^|\/)\.claude\/(agents|commands|hooks|output-styles|rules|skills|workflows)\/|(^|\/)\.mcp\.json$/;
const agentFiles = added.filter((path) => AUTO_LOADED.test(path)).map((path) => `- ${path}`);

const settings = [...upstream.keys()]
  .filter((path) => /(^|\/)\.claude\/settings\.json$/.test(path))
  .map((path) => `- ${path}\n${indent(git("diff", "--no-ext-diff", "--no-color", "--no-renames", base, tip, "--", path).trim(), 4)}`);

const changes = pulls.map(
  ({ name, title, body, devOnly }) =>
    `- ${name} ${title}${devOnly ? " [dev-only]" : ""}${body ? `\n${indent(body, 4)}` : ""}`,
);

function section(title, items, empty = "None.") {
  console.log(`\n## ${title} (${items.length})\n\n${items.length > 0 ? items.join("\n") : empty}`);
}

console.log(`# Update from upstream: ${pulls.length} change${pulls.length === 1 ? "" : "s"}`);
section("Conflicts", conflicts);
section("Changed here and by upstream, merged cleanly", clean);
section(
  "Customisations it touches",
  hits,
  ledger ? "None." : `Couldn't check: there's no ${ledgerPath}.`,
);
section("New database migrations", migrations);
section("Changes to scripts/local", scriptCommits);
section("New agent files that load by themselves", agentFiles);
section("Changes to .claude/settings.json, which apply already", settings);
section("What's in the update", changes);
