# Whole-App Report Server Performance Review Methodology

**Status:** Vector overlay. Shared manifest, workflow, citations, and Appendix B:
[WHOLE_APP_REVIEW_METHODOLOGY.md](./WHOLE_APP_REVIEW_METHODOLOGY.md).  
**Skill:** `skills/whole-app-report-server-performance-review/SKILL.md`

**Purpose:** Findings-only review at branch tip for how long report-server jobs take, what they hold up, and how
close they come to the server's limits. The unit is a **job**, followed from the request to the finished report.
Page loads and API routes belong to the [performance vector](./WHOLE_APP_PERFORMANCE_REVIEW_METHODOLOGY.md).

---

## Delta from base

| Topic | Report server performance vector |
| --- | --- |
| **Axis** | Wait from request to finished report, delay to other jobs, and memory headroom × how often it runs × how cost grows with data |
| **Scan profile** | `report-server-performance`, limited to the report server and the shared packages |
| **Deliverable** | `docs/WHOLE_APP_REPORT_SERVER_PERFORMANCE_REVIEW_<model-slug>_YYYY-MM-DD.md` |
| **Extra steps** | [Job traces](#job-traces-before-lane-work) before the lanes; [measuring](#measuring) between the lanes and dedupe; [prior work](#prior-work) before finalizing |
| **Extra sections** | **Jobs** table after At a glance; **Plan of action** last |
| **Evidence label** | Every finding is **measured (field)**, **measured (server)**, **measured (lab)**, or **inferred** |

## Run

```bash
MODEL_SLUG=<your-model-slug> pnpm review:freeze report-server-performance
pnpm review:scans report-server-performance
pnpm review:report-matrix
```

## The limits

Read the current values from the code before relying on these:

| Limit | Value | Where |
| --- | --- | --- |
| Jobs at once | 2, for every job type; the rest wait in memory | `QUEUE_CONCURRENCY` in `apps/report-server/src/index.ts` |
| Node heap | 384 MB; past it the process dies and every queued job is lost | `node_args` in the PM2 config |
| Node resident memory | 700 MB; PM2 checks every 30 s and restarts the server | `max_memory_restart` in the PM2 config |
| The box | 1 GB RAM (about 600 MB free when idle), 2 burstable CPUs, 2.7 GB swap. Chrome shares it and has no limit of its own | Lightsail bundle in `main.tf` |
| One thread | XLSX building, HTML rendering, CSV parsing and PDF merging block it. Meanwhile `/start-job` can't answer, and another job's Chrome can't fetch its stylesheet | Node |
| Database distance | The server is in Oregon (`main.tf`) and the database in Ohio: roughly 50 ms per round trip | Confirm with the maintainer |

## Evidence labels

Put the label on the severity line: `**Severity: High · Blast radius: medium · Evidence: measured (lab)**`. Add an
**Evidence** column to the At a glance table too.

| Label | Requires |
| --- | --- |
| **measured (field)** | Production job times, with window and sample size. Below about 20 jobs it's a signal only. |
| **measured (server)** | A number from the real box, such as a `pdf-validation --measured` run, with its run ID, date and commit. |
| **measured (lab)** | A `perf-report-server.sh` number, with data size, database delay, and number of runs. |
| **inferred** | The code path, the variable that cost grows with, and that variable's realistic size today. |

**The lab counts one way only.** Its CPU is far faster than the box's. A lab time over a line is over it in production
too, but a time under the line clears nothing. Multiply nothing: say the server time is unknown, or cite one.

## Severity rubric

| Severity | Meaning |
| --- | --- |
| **High** | **Measured only.** At a realistic data size: a routine report takes over 30 s from request to done (field p95 or lab median); or a job holds up other jobs, or stops the server from answering, for over 60 s; or a job reaches the heap cap or the PM2 limit, or on the box pushes it over 200 MB further into swap. |
| **Medium** | Measured cost below those lines that a waiting user notices (over about 5 s), or that takes most of the remaining memory; or inferred cost that grows with voters, committees, or rows on a routine job. |
| **Low** | Wasted work that is cheap at today's size, or slow work nobody waits for. |

**Routine** means run in normal use: committee rosters, sign-in sheets, voter lists, weight, vacancy and changes
reports. A yearly import isn't routine itself, but the jobs it delays are.
**Realistic** means a size the data or the app's own limits allow today. Say where the size came from.
An inferred finding is **Medium at most**. If field and lab disagree, the field decides the severity, unless it
predates a fix: then use the lab and say so.

## Job traces (before lane work)

Trace every job type in `enrichedReportDataSchema`: the two committee reports, sign-in sheet, weight summary, vacancy,
changes, petition outcomes, designating petition, voter list, absentee, voter import, and eligibility flagging. Where
PDF and XLSX differ, trace both. Record for each:

| Stage | Record |
| --- | --- |
| Request | Work before the job is queued, in `/api/generateReport` and `/start-job` |
| Queue | What can be ahead of it, and for how long |
| Fetch | Queries that wait for each other; rows and columns loaded against those used; filters applied after loading |
| Build | Size of the HTML, workbook or row set; copies alive at the same time; synchronous work |
| Render | Chrome launches, waiting in `setContent`, printing, merging |
| Deliver | Upload, callback, and what the user sees while waiting |

This pass reads code only, so mark the slowest stage as provisional and correct it after measuring. Put the result in
the deliverable as the **Jobs** table: job, size used, slowest stage, measured wait, peak memory, finding number.

## Lane emphasis

- **C (high):** The whole job path: fetch breadth, sequential queries, copies held in memory, blocking work, Chrome
  launches and waits, slicing and merging, concurrency against memory, cost paid once per job that could be shared.
- **D (high):** Absentee and voter import: streaming or whole file, batch size, statements per batch, round trips,
  how long one job holds a slot, what it does to the jobs beside it.
- **F (medium):** Shared packages the worker runs: search query building, voter record conversion, eligibility
  flagging, weights. Indexes behind the worker's own queries.
- **B (medium):** Scheduled and follow-up work that competes with user reports for the two slots.
- **A (low):** Only `/api/generateReport` and `/api/reportComplete`: what they add to the wait.
- **E (low):** Only how soon a finished report shows up after the callback.

## Mechanical scans

`scan-query-shape.txt`, `scan-loop-io.txt`, `scan-heavy-work.txt`, `scan-blocking-work.txt`, `scan-async-jobs.txt`.

Triage order: query-shape for each `findMany`, checking which loaded relations and columns are read; blocking-work for
anything whose input grows with rows; loop-io hits that contain a query; heavy-work for whole files and buffers held in
memory; async-jobs for what competes for a slot. Scans can't see memory held by a live reference or a relation that is
loaded and never read. Those come from the traces.

## Measuring

Rank candidates by *expected wait or memory × frequency* and measure from the top. List unavailable sources under Basis.

### 1. Production job times (the maintainer runs this)

`Report` records when each job was requested and finished. That covers queueing, the job, and the callback. Ask the
maintainer to run this read-only query and paste the result. Don't connect to production yourself.

```sql
SELECT "ReportType", coalesce(substring("fileKey" from '\.([a-z]+)$'), '-') AS format, count(*) AS jobs,
       round(percentile_cont(0.5) WITHIN GROUP (ORDER BY s)::numeric, 1) AS p50_s,
       round(percentile_cont(0.95) WITHIN GROUP (ORDER BY s)::numeric, 1) AS p95_s,
       round(max(s)::numeric, 1) AS max_s
FROM (SELECT *, extract(epoch FROM "completedAt" - "requestedAt") AS s FROM "Report"
      WHERE status = 'COMPLETED' AND "requestedAt" > now() - interval '90 days') r
GROUP BY 1, 2 ORDER BY jobs DESC;
```

It leaves out failed jobs, jobs lost in a restart, and eligibility jobs, which have no row. `CommitteeReport` covers
both committee reports. Ask which deploys fall in the window, because a fix makes older rows misleading.

### 2. The lab

```bash
scripts/review/perf-report-server.sh build           # image of the last commit; a few minutes the first time
scripts/review/perf-report-server.sh db              # fresh vft_perf_rs
scripts/review/perf-report-server.sh list            # cases
PERF_DB_DELAY_MS=50 scripts/review/perf-report-server.sh run roster-pdf voterlist-xlsx
scripts/review/perf-report-server.sh queries --reset # then run one case, then: queries
scripts/review/perf-report-server.sh drop            # at the very end
```

It runs the compiled server with production's node flags in a Linux container limited to about the memory the box has
for it, posts real jobs to `/start-job`, and prints time per stage, peak memory, and the longest time the server
couldn't answer. Each case gets a fresh server, a discarded warm-up, and 5 measured runs.

- **Use `PERF_DB_DELAY_MS=50`** for any job time you report. The script measures and prints the real round trip.
- **Measure overlap, not only single jobs.** `run import+roster-town-pdf` sends both at once; with three or more, the
  rest wait. Cover at least: two large PDFs, a voter list beside a PDF, and an import with several reports behind it.
- **Find where growth breaks.** Use `--rows` for absentee and import, and raise it until something fails. Exit code 2
  and `server died` are results, not script errors.
- **An idle machine.** The script warns when the Mac is busy. Memory results from a busy machine are usable; timings
  aren't. Only the main session measures, with no subagents running.
- **An import changes the data.** Run `db` again after one, before measuring anything else.

How to read the output:

- Spans are nested by call path, so a parent includes its children. `unspanned` is the rest of the job. One `db` span is
  one Prisma call, which may run several statements in a row.
- `needed` is memory the server and Chrome can't give back; judge headroom by it. `node` (resident) is what PM2
  compares with its limit. `chrome` (resident) counts shared pages more than once, so only compare it with other
  resident figures, such as the ones from `pdf-validation`.
- Memory is sampled every 50 ms, so a short spike can be missed.

What the lab doesn't show: upload and download time, the box's burstable CPU, an archive table the size of
production's, and the pinned Chrome build (it uses Debian's Chromium). Docker's own swap is smaller than the box's, so a
job killed for memory here might swap there instead. Petition outcomes have almost no rows in this data: judge that
report by its code, or add rows to `vft_perf_rs` and say so.

### 3. The box

`apps/report-server/pdf-validation/README.md` describes `render --measured`, which measures PDF time and memory on the
real server. It needs the maintainer. Cite existing runs first, and ask for a new one only if a High finding depends on
it. It covers PDF rendering alone: no queue, database, XLSX, imports or callback.

### Measurement safety

- Never source an env file to get a connection, and never send a job to the production report server.
- Write only to `vft_perf_rs`. Other `vft_*` databases belong to other work.
- Stop only containers this review started.
- The repo is public. The database holds real voter rows: in the deliverable, give aggregates and query shapes only.
  Report output is counted and dropped by the script; don't change that to look at it. `server.log` stays in the
  gitignored run directory, so put the key numbers in the deliverable.

## Prior work

Read this after the lanes, so it doesn't steer them, and before writing any finding. Check each number's date against
later changes, and link a finding to its open ticket instead of presenting it as new.

- `.scratch/report-server-provisioning/`: ticket 24 (large PDFs, with box measurements), 08 and 20 (measuring), 09 (two
  Chromes at once), 34 (absentee memory), 25 (restarts lose jobs).
- `.scratch/page-performance/issues/09-whole-app-performance-review.md`: the first performance review.
- The bulk-save performance doc from February 2025 under `docs/`: import batch times from the server's logs.
- Merges to `main` touching the report server since those dates, and open PRs.

Several costs are deliberate trade-offs recorded there: a fresh Chrome per PDF slice, `--single-process`, two jobs at
once, the 300-page limit, tagged PDFs. Challenge one only with a new measurement.

## Plan of action

After the findings, group the fixes into lanes that don't share files, so they can run in parallel. Score each item
**impact × reward × urgency**, 1 to 5 each, and say what can't run at the same time. This is the one exception to the
base rule against plans. Don't file tickets unless asked.

## Cross-vector routing

| Observation | Route to |
| --- | --- |
| Job lost on restart, stuck in `PROCESSING`, no retry. What makes the server restart for memory stays here | Async reliability |
| No alert, health check or log where one is needed | Operations readiness |
| Unauthenticated endpoint, oversized or malicious input | Trust boundary |
| Slow page, report list or API route | Performance & scale |
| Report shows fields it shouldn't | PII & data exposure |
| Duplicate report code with no measurable cost | Architecture & maintainability |

## Not a finding examples

- A blocking call that takes a few milliseconds at the largest realistic size.
- Over-fetching on a table with a small natural bound.
- A second query that needs the first one's result.
- Chrome's launch time by itself. It is the cost of a decision that was measured.
- Memory above normal that stays well inside the limits, with a second job beside it.

## Final checklist

- [ ] Every finding has an evidence label, and no inferred finding is High.
- [ ] No lab time is used to clear a job.
- [ ] Every lab number has its data size, database delay and run count, from a machine that wasn't busy.
- [ ] The Jobs table covers every job type, and each has a finding or an Already good entry.
- [ ] Overlapping jobs were measured, not only single ones.
- [ ] Basis lists the sources used, the ones unavailable, and the row counts assumed.
- [ ] Each finding was checked against prior work, recent merges and open tickets.
- [ ] No voter data, user identity, or literal query parameter appears in the deliverable.
- [ ] `vft_perf_rs` is dropped, after the last measurement.
