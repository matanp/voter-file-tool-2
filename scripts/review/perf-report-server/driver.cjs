// Runs inside the container. Starts the compiled report server with production's node flags, posts real jobs to
// /start-job, and measures them. Use it through perf-report-server.sh.
//
//   driver.cjs [--runs 5] [--rows N] [--no-warmup] <group>...     group = one case, or cases joined by + to overlap them
//
// Each group gets a freshly started server, one discarded warm-up (unless --no-warmup), then --runs measured runs. The database's query
// stats are cleared after the warm-up, so they cover the last group's measured runs only.
const { fork } = require('node:child_process');
const { createHmac, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createRequire } = require('node:module');
const { gzipSync } = require('node:zlib');

const ROOT = '/repo/apps/report-server';
const FILES = '/tmp/perf-files';
const PORT = 8080;
const CALLBACK_PORT = 9099;
// RAM on the 1 GB box for the server and Chrome together: about 600 MB free when idle, plus the idle server's own 100.
const BOX_RAM_MB = 700;
const requireServer = createRequire(`${ROOT}/dist/index.js`);

const county = { scope: 'countywide' };
const town = { scope: 'jurisdiction', cityTown: 'GREECE' };
const year = { dateFrom: '2026-01-01', dateTo: '2026-12-31', includePetitionOutcomes: true };
const person = (i) => ({ name: `Candidate Number ${i}`, address: `${i} Example Street, Rochester NY 14600` });
const voterFields = () => {
  const { STRING_FIELDS, DATE_FIELDS, NUMBER_FIELDS } = requireServer('@voter-file-tool/shared-validators');
  return [...STRING_FIELDS, ...DATE_FIELDS, ...NUMBER_FIELDS];
};

// name -> [default size of its input file, or null; job; { internal: true } to skip /start-job]. `seed` is what making the
// input file returned.
const CASES = {
  'ld-pdf': [null, () => ({ type: 'ldCommittees', format: 'pdf' })],
  'ld-xlsx': [null, () => ({ type: 'ldCommittees', format: 'xlsx' })],
  'roster-pdf': [null, () => ({ type: 'committeeRoster', format: 'pdf', ...county, includeFields: ['telephone', 'email'] })],
  'roster-xlsx': [null, () => ({ type: 'committeeRoster', format: 'xlsx', ...county, includeFields: ['telephone', 'email'] })],
  'roster-town-pdf': [null, () => ({ type: 'committeeRoster', format: 'pdf', ...town, includeFields: ['telephone'] })],
  'signin-pdf': [null, () => ({ type: 'signInSheet', format: 'pdf', ...county })],
  'signin-town-pdf': [null, () => ({ type: 'signInSheet', format: 'pdf', ...town })],
  'weights-pdf': [null, () => ({ type: 'designationWeightSummary', format: 'pdf', ...county })],
  'weights-xlsx': [null, () => ({ type: 'designationWeightSummary', format: 'xlsx', ...county })],
  'vacancy-pdf': [null, () => ({ type: 'vacancyReport', format: 'pdf', ...county, vacancyFilter: 'all' })],
  'vacancy-xlsx': [null, () => ({ type: 'vacancyReport', format: 'xlsx', ...county, vacancyFilter: 'all' })],
  'vacancy-town-pdf': [null, () => ({ type: 'vacancyReport', format: 'pdf', ...town, vacancyFilter: 'all' })],
  'changes-pdf': [null, () => ({ type: 'changesReport', format: 'pdf', ...county, ...year })],
  'changes-xlsx': [null, () => ({ type: 'changesReport', format: 'xlsx', ...county, ...year })],
  'changes-town-pdf': [null, () => ({ type: 'changesReport', format: 'pdf', ...town, ...year })],
  'outcomes-pdf': [null, () => ({ type: 'petitionOutcomesReport', format: 'pdf', ...county })],
  'outcomes-xlsx': [null, () => ({ type: 'petitionOutcomesReport', format: 'xlsx', ...county })],
  'petition-pdf': [null, () => ({
    type: 'designatedPetition', format: 'pdf',
    payload: {
      candidates: [1, 2, 3, 4].map((i) => ({ ...person(i), office: 'Member of County Committee' })),
      vacancyAppointments: [5, 6, 7].map(person), party: 'Democratic', electionDate: '2026-06-23', numPages: 25,
    },
  })],
  // Every field, and a search that hits the 20,000-row export limit.
  'voterlist-xlsx': [null, () => ({
    type: 'voterList', format: 'xlsx', searchQuery: [{ field: 'party', values: ['DEM'] }], includeFields: voterFields(),
  })],
  'absentee-xlsx': [20000, () => ({ type: 'absenteeReport', format: 'xlsx', csvFileKey: 'csv-uploads/absentee.csv' })],
  // Re-imports existing voters as a newer file, so every row is an update, which is what most rows of a real import are.
  // The server queues an eligibility job after it. /start-job takes only last year to next year, and a later year is still newer.
  import: [50000, (seed) => ({
    type: 'voterImport', format: 'txt', fileKey: 'voter-file-uploads/voters.csv', fileName: 'voters.csv',
    year: Math.max(seed.year, new Date().getFullYear() - 1), recordEntryNumber: ++seed.entry,
  })],
  // /start-job refuses eligibility jobs, so this one goes straight into the server's queue (preload.cjs), as the server's own are.
  eligibility: [null, () => ({ type: 'boeEligibilityFlagging', format: 'txt' }), { internal: true }],
};

const now = () => performance.timeOrigin + performance.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length === 0 ? null : s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const die = (message) => { console.error(`perf-report-server: ${message}`); process.exit(1); };

// ------------------------------------------------------------------ input files

/** Runs in its own process, so its memory is gone before anything is measured. */
async function makeInput(kind, rows) {
  fs.mkdirSync(FILES, { recursive: true });
  if (kind === 'round-trip') {
    const prisma = new (requireServer('@prisma/client').PrismaClient)();
    const times = [];
    for (let i = 0; i < 12; i++) {
      const start = now();
      await prisma.$queryRawUnsafe('select 1');
      times.push(now() - start);
    }
    const [size] = await prisma.$queryRawUnsafe(`select (select count(*) from "VoterRecord")::int as voters,
      (select count(*) from "CommitteeList" c join "CommitteeTerm" t on t.id = c."termId" where t."isActive")::int as committees,
      (select count(*) from "CommitteeMembership" m join "CommitteeTerm" t on t.id = m."termId" where t."isActive" and m.status = 'ACTIVE')::int as members`);
    await prisma.$disconnect();
    return { roundTripMs: median(times), ...size };
  }
  if (kind === 'clear-query-stats') {
    const prisma = new (requireServer('@prisma/client').PrismaClient)();
    await prisma.$executeRawUnsafe('select pg_stat_statements_reset(0, (select oid from pg_database where datname = current_database()), 0)');
    await prisma.$disconnect();
    return {};
  }
  if (kind === 'absentee') {
    const headers = requireServer('./reportTypes/absenteeStandardBallotRequest').ABSENTEE_STANDARD_BALLOT_REQUEST_HEADERS;
    const out = fs.createWriteStream(`${FILES}/absentee.csv`);
    out.write(`${headers.join(',')}\n`);
    // Columns the calculator reads get plausible values; the rest are 3 in 5 filled.
    const real = { Ward: (i) => String(16 + (i % 30)), 'Last Received Delivery Status': (i) => (i % 2 ? 'Received' : '') };
    for (let i = 0; i < rows; i++) {
      const cells = headers.map((h, k) =>
        real[h] ? real[h](i) : /date/i.test(h) ? `0${1 + (i % 9)}/1${i % 9}/2026` : /party/i.test(h) ? ['DEM', 'REP', 'BLK'][i % 3] : k % 5 < 3 ? `v${k}-${i % 977}xx` : '');
      if (!out.write(`${cells.join(',')}\n`)) await new Promise((resolve) => out.once('drain', resolve));
    }
    await new Promise((resolve) => out.end(resolve));
    return { rows };
  }
  const { PrismaClient } = requireServer('@prisma/client');
  const fields = Object.keys(requireServer('@voter-file-tool/voter-import-processor').exampleVoterRecord);
  const prisma = new PrismaClient();
  const [latest] = await prisma.$queryRawUnsafe('select "latestRecordEntryYear" as year, max("latestRecordEntryNumber") as entry from "VoterRecord" group by 1 order by 1 desc limit 1');
  const select = fields.map((f) => (['DOB', 'lastUpdate', 'originalRegDate'].includes(f) ? `coalesce(to_char("${f}", 'MM/DD/YYYY'), '01/01/1970') as "${f}"` : `"${f}"`)).join(', ');
  const out = fs.createWriteStream(`${FILES}/voters.csv`);
  const cell = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  let last = '';
  let done = 0;
  while (done < rows) {
    const page = await prisma.$queryRawUnsafe(`select ${select} from "VoterRecord" where "VRCNUM" > $1 order by "VRCNUM" limit $2`, last, Math.min(5000, rows - done));
    if (page.length === 0) break;
    for (const row of page) out.write(`${fields.map((f) => cell(row[f])).join(',')}\n`);
    last = page.at(-1).VRCNUM;
    done += page.length;
  }
  await new Promise((resolve) => out.end(resolve));
  await prisma.$disconnect();
  return { rows: done, year: Number(latest.year), entry: Number(latest.entry) };
}

const inputInChild = (kind, rows) =>
  new Promise((resolve, reject) => {
    const child = fork(__filename, ['--make-input', kind, String(rows)]);
    child.once('message', resolve);
    child.once('exit', (code) => code && reject(new Error(`preparing ${kind} failed`)));
  });

// ------------------------------------------------------------------ sampling

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const PAGE_KB = 4;

/** Pid and resident MB of every Chrome process in the container, whichever server started it. */
function chromeProcesses() {
  const found = [];
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    const stat = read(`/proc/${pid}/stat`);
    if (/\((chrom|headless)/.test(stat)) found.push({ pid: Number(pid), rssMb: residentMb(stat) });
  }
  return found;
}
const residentMb = (stat) => ((Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[21]) || 0) * PAGE_KB) / 1024;

/**
 * MB. `needed` is what the server and Chrome can't give back: the container's anonymous memory plus swap, without this
 * driver. Judge headroom by it. `node` and `chrome` are resident sizes, comparable with pdf-validation's; Chrome's counts
 * memory its processes share once per process, so it overstates.
 */
function sampleMemory(serverPid) {
  const node = residentMb(read(`/proc/${serverPid}/stat`));
  const chrome = chromeProcesses().reduce((sum, p) => sum + p.rssMb, 0);
  const swap = Number(read('/sys/fs/cgroup/memory.swap.current')) / 2 ** 20;
  const anon = Number(/^anon (\d+)/m.exec(read('/sys/fs/cgroup/memory.stat'))?.[1] ?? 0) / 2 ** 20;
  const own = Number(/RssAnon:\s+(\d+)/.exec(read('/proc/self/status'))?.[1] ?? 0) / 1024;
  return { needed: anon + swap - own, node, chrome, swap };
}
const oomKills = () => Number(/oom_kill (\d+)/.exec(read('/sys/fs/cgroup/memory.events'))?.[1] ?? 0);

/** Samples memory, and times a small request to the server: while its event loop is blocked, /start-job can't answer either. */
function startSampler(serverPid, pm2LimitMb) {
  const peak = { needed: 0, node: 0, chrome: 0, swap: 0 };
  let overPm2Ms = 0;
  let sampledAt = now();
  let stall = 0;
  let on = true;
  const memory = setInterval(() => {
    const sample = sampleMemory(serverPid);
    for (const [k, v] of Object.entries(sample)) peak[k] = Math.max(peak[k], v);
    const at = now();
    if (sample.node > pm2LimitMb) overPm2Ms += at - sampledAt;
    sampledAt = at;
  }, 50);
  const probing = (async () => {
    while (on) {
      const start = now();
      await fetch(`http://127.0.0.1:${PORT}/tailwind.css`).then((r) => r.arrayBuffer()).catch(() => {});
      stall = Math.max(stall, now() - start);
      await sleep(50);
    }
  })();
  return async () => {
    on = false;
    clearInterval(memory);
    await probing;
    return { peakMb: peak, stallMs: stall, overPm2Ms };
  };
}

// ------------------------------------------------------------------ server

async function startServer(log) {
  const { node_args: nodeArgs } = require(`${ROOT}/ecosystem.config.js`).apps[0];
  const jobs = new Map();
  const job = (id) => jobs.get(id) ?? jobs.set(id, { spans: [] }).get(id);
  const server = { jobs, exited: null };
  server.child = fork(`${ROOT}/dist/index.js`, [], {
    cwd: ROOT,
    execArgv: [...nodeArgs, '-r', path.join(__dirname, 'preload.cjs')],
    stdio: ['ignore', log, log, 'ipc'],
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(PORT), PERF_FILES_DIR: FILES,
      CALLBACK_URL: `http://127.0.0.1:${CALLBACK_PORT}/done`, WEBHOOK_SECRET: 'local-only', START_JOB_SECRET, BOE_FLAGGING_RESCAN_ENABLED: 'false',
      R2_ACCOUNT_ID: 'x', R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x', R2_BUCKET_NAME: 'x',
    },
  });
  const ready = new Promise((resolve, reject) => {
    server.child.once('exit', (code, signal) => {
      server.exited = signal ?? `code ${code}`;
      reject(new Error(`server exited (${server.exited}); see server.log`));
    });
    server.child.on('message', (m) => {
      if (m.type === 'ready') return m.unpatched.length ? reject(new Error(`preload.cjs no longer matches: ${m.unpatched.join(', ')}`)) : resolve();
      const j = job(m.jobId);
      if (m.type === 'job-queued') Object.assign(j, { queued: m.at, jobType: m.jobType });
      else if (m.type === 'job-start') j.start = m.at;
      else if (m.type === 'job-end') j.end = m.at;
      else if (m.type === 'job-error') j.error = m.error;
      else if (m.type === 'output') j.bytes = m.bytes;
      else if (m.type === 'span') j.spans.push(m);
    });
  });
  ready.catch(() => {});
  await ready;
  return server;
}

/**
 * Leaves nothing running that the next group would measure. SIGKILL, because Puppeteer answers SIGTERM by closing Chrome
 * without ending node. Chrome outlives a killed or crashed node, so it is killed separately.
 */
async function stopServer(server) {
  if (!server.exited) {
    const gone = new Promise((resolve) => server.child.once('exit', resolve));
    server.child.kill('SIGKILL');
    await gone;
  }
  const deadline = now() + 10_000;
  for (let left = chromeProcesses(); left.length; left = chromeProcesses()) {
    if (now() > deadline) throw new Error('Chrome is still running after SIGKILL, so later memory figures would be wrong');
    for (const { pid } of left) try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
    await sleep(50);
  }
}

const START_JOB_SECRET = randomBytes(16).toString('hex');

/** Signed the way the frontend signs it: HMAC-SHA256 of `<unix seconds>.<gzipped body>`. */
async function post(body) {
  const gzipped = gzipSync(JSON.stringify(body));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `sha256=${createHmac('sha256', START_JOB_SECRET).update(`${timestamp}.`).update(gzipped).digest('hex')}`;
  const res = await fetch(`http://127.0.0.1:${PORT}/start-job`, {
    method: 'POST', body: gzipped,
    headers: { 'Content-Type': 'application/json', 'x-webhook-timestamp': timestamp, 'x-webhook-signature': signature },
  });
  if (!res.ok) throw new Error(`/start-job ${res.status}: ${(await res.text()).slice(0, 400)}`);
}

/** Posts every case of a group in order, then waits for the queue to empty, follow-up jobs included. */
async function runOnce(server, names, seed, pm2LimitMb) {
  server.jobs.clear();
  const oomBefore = oomKills();
  const stop = startSampler(server.child.pid, pm2LimitMb);
  const labels = new Map();
  const sentAt = new Map();
  let failure = null;
  try {
    for (const name of names) {
      const jobId = `c${randomBytes(12).toString('hex')}`;
      labels.set(jobId, name);
      sentAt.set(jobId, now());
      const job = { name, description: 'perf', reportAuthor: 'perf', jobId, ...CASES[name][1](seed) };
      if (CASES[name][2]?.internal) server.child.send({ type: 'push-job', job });
      else await post(job);
    }
    const deadline = now() + 30 * 60_000;
    while ([...labels.keys()].some((id) => !server.jobs.get(id)?.end) || [...server.jobs.values()].some((j) => j.queued && !j.end)) {
      if (server.exited) throw new Error(`server died (${server.exited})`);
      if (now() > deadline) throw new Error('timed out after 30 minutes');
      await sleep(20);
    }
  } catch (error) {
    // A dead server can surface as a failed request before its exit event arrives.
    await sleep(200);
    failure = server.exited ? `server died (${server.exited})` : error.message;
  }
  const { peakMb, stallMs, overPm2Ms } = await stop();
  const jobs = [...server.jobs].map(([id, j]) => {
    const top = j.spans.filter((s) => !s.span.includes(' > ')).sort((a, b) => a.start - b.start);
    let covered = 0;
    let until = 0;
    for (const s of top) {
      covered += Math.max(0, s.end - Math.max(s.start, until));
      until = Math.max(until, s.end);
    }
    const spans = {};
    for (const s of j.spans) {
      const entry = (spans[s.span] ??= { ms: 0, count: 0, busyMs: 0, heapMbAtEnd: 0 });
      entry.ms += s.end - s.start;
      entry.count += 1;
      entry.busyMs += s.busyMs;
      entry.heapMbAtEnd = Math.max(entry.heapMbAtEnd, s.heapMbAtEnd);
    }
    if (j.end) spans.unspanned = { ms: j.end - j.start - covered, count: 1, busyMs: 0, heapMbAtEnd: 0 };
    const sent = sentAt.get(id) ?? j.queued; // a follow-up job is never sent
    return {
      case: labels.get(id) ?? `(follow-up) ${j.jobType}`, error: j.error ?? null, bytes: j.bytes ?? null,
      totalMs: j.end ? j.end - sent : null, waitMs: j.start ? j.start - sent : null, spans,
    };
  });
  return { jobs, peakMb, stallMs, overPm2Ms, oomKills: oomKills() - oomBefore, failure };
}

// ------------------------------------------------------------------ report

const ms = (v) => (v == null ? '-' : v >= 10_000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const range = (values) => `${ms(median(values))} (${ms(Math.min(...values))} to ${ms(Math.max(...values))})`;

const busy = (spans) => {
  const b = median(spans.map((s) => s.busyMs));
  return b >= 50 ? `  [server thread busy ${ms(b)}]` : '';
};
const isBad = (run) => Boolean(run.failure || run.oomKills || run.jobs.some((j) => j.error));

/** Failed runs are listed with their own peaks and left out of every median. */
function print(group, sizes, all, pm2LimitMb) {
  const runs = all.filter((r) => !isBad(r) && !r.warmUp);
  console.log(`\n## ${group}: ${runs.length} good run(s)${sizes ? ` · input ${sizes}` : ''}`);
  for (const [i, run] of all.entries()) {
    if (!isBad(run)) continue;
    const label = run.warmUp ? 'WARM-UP' : `RUN ${i + (all[0].warmUp ? 0 : 1)}`;
    const at = `needed ${Math.round(run.peakMb.needed)} MB, node ${Math.round(run.peakMb.node)} MB`;
    if (run.failure) console.log(`  ${label} FAILED: ${run.failure} (${at})${/SIGABRT/.test(run.failure) ? ': node ran out of its heap limit, which production has too' : ''}`);
    if (run.oomKills) console.log(`  ${label}: the container ran out of memory and lost ${run.oomKills} process(es) (${at}). That is this lab's limit: raise PERF_MEMORY_MB`);
    for (const j of run.jobs) if (j.error) console.log(`  ${label} ${j.case} FAILED: ${j.error}`);
  }
  if (runs.length === 0) return;
  const peak = (k) => { const v = runs.map((r) => r.peakMb[k]); return `${Math.round(median(v))} (max ${Math.round(Math.max(...v))})`; };
  console.log(`  peak MB, median: needed ${peak('needed')} · swap ${peak('swap')} · resident: node ${peak('node')}, chrome ${peak('chrome')}`);
  const over = Math.max(...runs.map((r) => r.peakMb.needed)) - BOX_RAM_MB;
  if (over > 0) console.log(`  about ${Math.round(over)} MB more than the box has in RAM, so it would swap there`);
  const passed = runs.filter((r) => r.peakMb.node > pm2LimitMb);
  if (passed.length) {
    const total = (r) => r.overPm2Ms + r.heldPm2Ms;
    const worst = passed.reduce((a, b) => (total(b) > total(a) ? b : a));
    console.log(`  node passed PM2's ${pm2LimitMb} MB limit in ${passed.length} run(s), at worst for ${worst.heldPm2Ms >= PM2_WATCH_MS ? 'at least ' : ''}${ms(total(worst))}: ${ms(worst.overPm2Ms)} during the run and ${ms(worst.heldPm2Ms)} after it (PM2 checks every 30 s)`);
  }
  console.log(`  longest stall of the server: ${range(runs.map((r) => r.stallMs))}`);
  for (const name of new Set(runs.flatMap((r) => r.jobs.map((j) => j.case)))) {
    const jobs = runs.flatMap((r) => r.jobs).filter((j) => j.case === name && j.totalMs != null && !j.error);
    if (jobs.length === 0) { console.log(`  ${name}: never finished`); continue; }
    console.log(`  ${name}: ${range(jobs.map((j) => j.totalMs))} from sending to done, of which ${ms(median(jobs.map((j) => j.waitMs)))} before it started${jobs[0].bytes ? `; output ${(jobs[0].bytes / 2 ** 20).toFixed(1)} MB` : ''}`);
    for (const span of Object.keys(jobs[0].spans)) {
      const seen = jobs.map((j) => j.spans[span]).filter(Boolean);
      const time = median(seen.map((s) => s.ms));
      if (time < 5) continue;
      console.log(`    ${ms(time).padStart(8)}  ${span}${seen[0].count > 1 ? ` (${seen[0].count} calls, summed)` : ''}${busy(seen)}`);
    }
  }
}

const PM2_WATCH_MS = 35_000;
/** After a run that passed PM2's limit: how many ms node's memory stays over it. A short spike between PM2's checks does no harm. */
async function watchPm2Limit(server, limitMb) {
  const start = now();
  while (now() - start < PM2_WATCH_MS && !server.exited && sampleMemory(server.child.pid).node > limitMb) await sleep(250);
  return now() - start;
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--make-input') {
    process.send(await makeInput(args[1], Number(args[2])));
    return process.disconnect();
  }
  if (args[0] === '--list') return console.log(Object.keys(CASES).join('\n'));
  let runs = 5;
  let rows = null;
  let warmUp = true;
  const groups = [];
  while (args.length) {
    const arg = args.shift();
    if (arg === '--no-warmup') warmUp = false;
    else if (arg === '--runs' || arg === '--rows') {
      const n = Number(args.shift());
      if (!Number.isInteger(n) || n < 1) die(`${arg} needs a positive number`);
      if (arg === '--runs') runs = n;
      else rows = n;
    } else groups.push(arg.split('+'));
  }
  if (!groups.length) die(`name at least one case: ${Object.keys(CASES).join(' ')}`);
  for (const name of groups.flat()) if (!CASES[name]) die(`unknown case '${name}'; run the list command`);
  // Two full-size imports back to back ran Docker's VM out of memory and crashed the shared Postgres.
  const imports = groups.flat().filter((name) => name === 'import').length;
  if (imports && (rows ?? CASES.import[0]) > 200_000 && (warmUp || runs > 1 || imports > 1)) {
    die('an import over 200,000 rows runs once: use --runs 1 --no-warmup, and name import once');
  }

  const { roundTripMs, ...data } = await inputInChild('round-trip', 0);
  console.log(`database round trip, measured: ${roundTripMs.toFixed(1)} ms · data: ${data.voters} voters, ${data.committees} committees, ${data.members} active members`);
  const pm2LimitMb = parseInt(require(`${ROOT}/ecosystem.config.js`).apps[0].max_memory_restart, 10);

  // Closes every connection: after a long stall the server could otherwise reuse one that this process has already timed out.
  const callback = http.createServer((req, res) => { req.resume(); req.on('end', () => res.writeHead(200, { Connection: 'close' }).end('{}')); }).listen(CALLBACK_PORT, '127.0.0.1');
  const out = process.env.PERF_OUT_DIR;
  const log = fs.openSync(`${out}/server.log`, 'a');
  let bad = false;
  const size = (name) => rows ?? CASES[name][0];
  for (const names of groups) {
    const group = names.join('+');
    let seed = {};
    const written = [];
    if (names.includes('absentee-xlsx')) written.push(`absentee-xlsx ${(await inputInChild('absentee', size('absentee-xlsx'))).rows} rows`);
    if (names.includes('import')) {
      seed = await inputInChild('voters', size('import'));
      written.push(`import ${seed.rows} rows`);
    }
    const sizes = written.join(', ');
    const server = await startServer(log);
    const results = [];
    if (!warmUp) await inputInChild('clear-query-stats', 0);
    for (let i = warmUp ? 0 : 1; i <= runs; i++) {
      const run = await runOnce(server, names, seed, pm2LimitMb);
      run.heldPm2Ms = !isBad(run) && run.peakMb.node > pm2LimitMb ? await watchPm2Limit(server, pm2LimitMb) : 0;
      if (i > 0 || isBad(run)) results.push({ ...run, warmUp: i === 0 });
      if (run.failure) break;
      if (i === 0) await inputInChild('clear-query-stats', 0);
      await sleep(500);
    }
    await stopServer(server);
    bad ||= results.some(isBad);
    print(group, sizes, results, pm2LimitMb);
    fs.appendFileSync(`${out}/results.jsonl`, `${JSON.stringify({ at: new Date().toISOString(), group, sizes, data, pm2LimitMb, conditions: process.env.PERF_CONDITIONS, roundTripMs, runs: results })}\n`);
  }
  callback.close();
  callback.closeAllConnections();
  process.exitCode = bad ? 2 : 0;
}
main().catch((error) => die(error.stack));
