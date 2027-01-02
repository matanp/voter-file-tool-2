// Asks the running app to plan or apply a roster that's already in its data folder, and prints the answer as counts.
// Exits with 0, or 1 if it failed, 2 if the plan has a committee with too many members, and 3 if the app refused before
// writing anything. Use through scripts/local/load-roster, which makes the sign-in and the copy.
//
// The answer holds voters' names and addresses. Only print what's picked out below, never the answer itself.
import { request } from "node:http";

const [, , mode, port, fileName] = process.argv;
const FAILED = 1;
const TOO_MANY = 2;
const REFUSED = 3;

/** With no time limit, unlike fetch: a large roster can take minutes. */
function send(method, path, headers = {}, body = "") {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => {
        let json;
        try {
          json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          // Left undefined: it isn't the app's own answer.
        }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

function stop(message, code = FAILED) {
  console.error(message);
  process.exit(code);
}

const people = (n) => `${n} ${n === 1 ? "person" : "people"}`;
/** Messages about a row quote its cells, and a shifted row can have a name in any of them. */
const withoutQuotes = (text) => text.split('"')[0].trim().replace(/[:,]$/, "");

function townName({ cityTown, legDistrict, electionDistrict }) {
  return `${cityTown}${legDistrict > 0 ? ` LD ${legDistrict}` : ""} ED ${electionDistrict}`;
}

/** [[key, items]], in order of first appearance. */
function groupBy(items, key) {
  const groups = new Map();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return [...groups];
}

function printCapacity(failures) {
  console.log("It can't be loaded, because these committees would have too many members:");
  for (const { committee, memberCount, maxSeats } of failures) {
    console.log(`  ${committee}: ${memberCount} listed, ${maxSeats} allowed`);
  }
}

function printPlan({ counts, removals, rejectedRows, capacityFailures }) {
  console.log(`Rows read: ${counts.entries}, of which ${counts.matchedVoters} are in the voter file`);
  console.log(`To add: ${people(counts.activations)}`);
  console.log(`Already in their committee: ${people(counts.unchanged)}`);
  console.log(`To remove, because the file doesn't list them in that committee or their row can't be read (this includes moves to another one): ${people(counts.removals)}`);
  for (const [committee, group] of groupBy(removals, (r) => townName(r.committee))) {
    console.log(`  ${committee}: ${group.length}`);
  }
  console.log(`To check by hand, because they don't match the voter file or another committee has them: ${people(counts.discrepancies)}`);
  console.log(`Rows that couldn't be read: ${counts.rejectedRows}`);
  for (const [reason, group] of groupBy(rejectedRows, (r) => withoutQuotes(r.reason))) {
    console.log(`  ${reason}: row ${group.map((r) => r.sourceRow).join(", ")}`);
  }
  if (capacityFailures.length > 0) printCapacity(capacityFailures);
}

function printApplied({ counts }) {
  console.log(`Loaded. Added: ${people(counts.activations)}. Removed: ${people(counts.removals)}.`);
  if (counts.skippedActivations > 0) {
    console.log(`Not added, because another committee has them: ${people(counts.skippedActivations)}`);
  }
  console.log(`To check by hand: ${people(counts.discrepancies)}`);
}

try {
  // Before the sign-in is sent anywhere.
  const ping = await send("GET", "/api/auth/session");
  if (ping.status !== 200 || ping.json === undefined) {
    stop(`Something is using port ${port}, but it isn't answering as the app does. Try scripts/local/start.`, REFUSED);
  }
} catch {
  stop("The app isn't answering. Try scripts/local/start.", REFUSED);
}

let answer;
try {
  answer = await send(
    "POST",
    "/api/admin/bulkLoadCommittees",
    { "content-type": "application/json", cookie: `authjs.session-token=${process.env.SESSION_TOKEN}` },
    JSON.stringify({ format: "boe-elected-list", fileName, dryRun: mode !== "apply" }),
  );
} catch {
  stop("The app stopped answering partway.");
}

const { status, json } = answer;
if (status === 401) stop("The app didn't accept the sign-in. It may be running on another database.", REFUSED);
if (status === 404) stop("The app didn't find the file. It may be running from another folder.", REFUSED);
if (status === 422) {
  if (json?.capacityFailures) printCapacity(json.capacityFailures);
  else console.error(`The app refused the file: ${withoutQuotes(String(json?.error ?? "no reason given"))}`);
  process.exit(REFUSED);
}
if (status !== 200 || json?.success !== true) {
  stop(`The app failed while reading or loading the roster (status ${status}). Its log may say why.`);
}

if (mode === "apply") {
  printApplied(json.applied);
} else {
  printPlan(json);
  if (json.capacityFailures.length > 0) process.exitCode = TOO_MANY;
}
