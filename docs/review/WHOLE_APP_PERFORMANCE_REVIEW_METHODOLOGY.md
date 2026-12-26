# Whole-App Performance & Scale Review Methodology

**Status:** Vector overlay. Shared manifest, workflow, citations, and Appendix B:
[WHOLE_APP_REVIEW_METHODOLOGY.md](./WHOLE_APP_REVIEW_METHODOLOGY.md).  
**Skill:** `skills/whole-app-performance-review/SKILL.md`

**Purpose:** Findings-only review at branch tip for where users wait in the UI, and why. Frontend
performance leads: page loads, interaction delay, request waterfalls, and render cost, followed down
through the API to query shape, N+1, and over-fetching. Jobs that run on the report server have their own
[vector](./WHOLE_APP_REPORT_SERVER_PERFORMANCE_REVIEW_METHODOLOGY.md). Not a code-tidiness review: a
slow-looking pattern over ten rows is not a finding.

---

## Delta from base

| Topic | Performance & scale vector |
| --- | --- |
| **Axis** | User-visible wait or resource exhaustion × how often it runs × how cost grows with data |
| **Scan profile** | `performance-scale` |
| **Deliverable** | `docs/WHOLE_APP_PERFORMANCE_REVIEW_<model-slug>_YYYY-MM-DD.md` |
| **Extra steps** | [Journey traces](#journey-traces-before-lane-work) before the lanes; [measuring](#measuring) between the lanes and dedupe |
| **Evidence label** | Every finding is **measured (field)**, **measured (lab)**, or **inferred** ([Evidence labels](#evidence-labels)) |

## Run

```bash
MODEL_SLUG=<your-model-slug> pnpm review:freeze performance
pnpm review:scans performance
```

## Evidence labels

Put the label on the severity line:
`**Severity: High · Blast radius: medium · Evidence: measured (field)**`. Add an
**Evidence** column to the At a glance table too.

| Label | Requires |
| --- | --- |
| **measured (field)** | A number from real users or production traces, with its source, window, and sample size. Below about 20 readings it's a signal only: confirm it in the lab. |
| **measured (lab)** | A number from the local production build or a local query plan, with data size, throttling, cold or warm, and the number of runs. |
| **inferred** | The code path, the variable that cost grows with, and that variable's realistic size today. |

A scan hit is none of these. It is a candidate until it has one of them.

## Severity rubric

| Severity | Meaning |
| --- | --- |
| **High** | **Measured only.** A routine page or action is slow: server p95 over 2 s, LCP p75 over 4 s, or INP p75 over 500 ms in the field, or a lab median over the same line with the [standard throttling](#measuring). Or a timeout or memory limit is reached at today's data size. |
| **Medium** | Measured cost below those lines that users still notice, or inferred cost that grows with voters, committees, or rows on a routine path. |
| **Low** | Wasted work that is cheap at today's size, or slow work on a rare path that nobody waits for. |

A number over a High line is still **Medium** when better evidence says users rarely meet it: field data for the same action
is well under the line, a few slow calls set the p95 while typical calls are fast, the field data predates a fix, or the
page is rarely opened. List each such number and its reason under At a glance.

An inferred finding is **Medium at most**. If it looks High, measure it or say in **Evidence** what
blocked the measurement.

## Journey traces (before lane work)

The unit of this review is a page load or an interaction, not a file. Start with what users wait for in
the UI, then follow that wait down to the database. Trace the 5–8 busiest journeys (by PostHog traffic,
or by product importance if it's unavailable). Cover at least: `/committees` first load, selecting a
committee, and adding a member; `/recordsearch` search and paging; `/reports`; and the signed-in `/`.

This first pass is a code trace plus one look at the loaded page. Mark the slowest layer as provisional,
then confirm or correct it in [Measuring](#measuring). For each journey, record:

| Layer | Record |
| --- | --- |
| First paint | What the server sends, and what it awaits before sending it |
| Hydration | Client JS for the route; whether visible controls ignore clicks until it finishes |
| Requests | The chain in order: which calls wait for another, and which repeat |
| API and database | Queries per call, how many run one after another, and rows read against rows shown |
| Render | Rows and components rendered, and what re-renders after typing, a click, or a mutation |
| Feedback | What the user sees while waiting: instant response, skeleton, stale data, or nothing |

Put the result in the deliverable as a **Journeys** table, straight after At a glance: journey, slowest
layer, measured wait, finding number.

A database finding on a UI path names the journey it slows. Report it with the journey if fixing the
query is the main fix, and don't list the same wait twice.

## Lane emphasis

Lane E leads. The lanes then cover what the journey traces missed.

- **E (high):** Request waterfalls after hydration, full reload or re-render after a small mutation,
  large tables without virtualization, input lag from work done on each keystroke, wide context
  re-renders, URL-driven state that waits on navigation, layout shift, large client-only imports,
  `"use client"` higher in the tree than it needs to be.
- **A (high):** Queries per request, sequential awaits that could run together, `findMany` without
  `take` or `select`, `count` beside every page, `OFFSET` depth, scope filters applied in JS after a
  full load, paginated routes that recompute the whole set.
- **F (high):** Indexes against real filters and sort orders, including tiebreakers; wide rows loaded
  by shared helpers; heavy shared modules pulled into client bundles.
- **B (medium):** Queries inside loops, long transactions and lock time, per-row writes that could be
  batched.
- **C (low):** Only the app side of a report: the form, the request, and how the finished report appears.
- **D (medium):** Uploads, per-row lookups, and bulk work in API routes that can outlast `maxDuration` or a
  transaction timeout.

## Mechanical scans

`scan-client-data.txt`, `scan-client-render.txt`, `scan-query-shape.txt`, `scan-loop-io.txt`,
`scan-heavy-work.txt`, `scan-api-routes.txt`.

Triage order: client-data for request chains, refetches, and effects that fetch; client-render for what
ships to and re-renders in the browser; query-shape hits on voter, membership, seat, audit, and report
tables; loop-io hits that contain a query or network call; then heavy-work for memory and batch limits.

The scans match lines, so they cannot see what is **missing**: no scan finds an unvirtualized table or a
component that re-renders too often. Those come from the journey traces. Open each `findMany` hit to
check for `take`, `select`, and an index that serves its `where` and `orderBy`. The
loop scan shows loops that await within about 10 lines, so check longer loop bodies by reading.

## Measuring

Rank candidates by *expected wait × frequency* and measure from the top. Use the sources available to
the session, and list the unavailable ones under Basis. Don't stop the review because one is missing.

1. **Real-user web vitals (PostHog).** LCP, INP, and CLS p75 per page with test accounts filtered out.
   Traffic is low, so one person's bad hour can move a p75: split by person before trusting it.
2. **Local page loads and interactions.** Use a production build on a throwaway database:

   ```bash
   pnpm install
   scripts/review/perf-app.sh db      # fresh vft_perf, with this checkout's migrations
   scripts/review/perf-app.sh build   # also prints first-load JS per route
   scripts/review/perf-app.sh start   # http://localhost:3210; run in the background
   ```

   `next dev` times are not evidence: it compiles on demand and bloats over time. Check the server log
   for errors before timing a page, since a page that failed to load its data still returns 200.

   Record LCP, the request chain, and long tasks during typing, selecting, and saving. Give the median
   of at least 5 runs, after one discarded warm-up. Standard throttling is 4× CPU with 10 Mbps and 40 ms
   latency, since users are mostly on Windows laptops. Set it through a Chrome DevTools Protocol session:
   `Emulation.setCPUThrottlingRate` and `Network.emulateNetworkConditions`. Block `**/monitoring**`, so
   the browser sends nothing to Sentry.
3. **Bundle size.** First-load JS per route from the build output.
4. **Production traces (Sentry).** p50/p95/p99, max, and count per transaction over 30 days, with
   `environment:vercel-production`. Put OR'd transactions in parentheses. Rank by p95 × count. Separate
   cold starts from warm requests. Check whether traces contain `db` spans before attributing time to
   the database.
5. **Local queries.** `scripts/review/perf-app.sh queries --reset`, do one thing in the app, then
   `scripts/review/perf-app.sh queries` lists the SQL it ran with calls, time, and rows. Get a plan for
   the slow ones with realistic values in place of `$1`:

   ```bash
   docker exec -e PGOPTIONS='-c default_transaction_read_only=on' vft-postgres-1 \
     sh -c 'psql -U "$POSTGRES_USER" -d vft_perf -c "$1"' _ 'EXPLAIN (ANALYZE, BUFFERS) SELECT …'
   ```

   Run it twice and give both times, since the first run may read from disk. Check existing indexes with
   `\d "VoterRecord"`: `schema.prisma` doesn't show indexes created in raw SQL migrations. The scope
   gate rejects migration paths in backticks, so name a migration in prose by its folder name.

**Local timings hide round trips.** The local database is on the same machine, while in production each
query crosses the network. A chain of sequential queries or an N+1 looks cheap locally. Count the
queries that wait for each other and estimate production cost as count × round-trip time. A fast local
time never clears a chatty path.

When done, stop the server by the PID you started and run `scripts/review/perf-app.sh drop`.

### Measurement safety

- `EXPLAIN ANALYZE` **executes** the statement. Use it for reads only, and never against production.
- Start the app only through `perf-app.sh`. Next loads `apps/frontend/.env` by itself, and that file can
  name the production database and the production PostHog project. The script refuses to run where env
  files exist, so use a worktree without them.
- Never source an env file to get a connection.
- Write only to `vft_perf`. `vft_ust` and `vft_ust_base` belong to the simulated-user runs.
- Don't load-test production or a shared preview.
- The repo is public. In the deliverable, give aggregates and query shapes: no voter data, user names or
  emails, session IDs, or literal parameters from traces. Raw output stays in the run directory,
  which is gitignored and goes away with the worktree, so put the key numbers in the deliverable.

## Plan of action

After the findings, group the fixes into lanes that don't share files, so they can run in parallel. Score each item
**impact × reward × urgency**, 1 to 5 each, and say what can't run at the same time. Date the plan, because it goes stale.
This is the one exception to the base rule against plans. Don't file tickets unless asked.

## Cross-vector routing

| Observation | Route to |
| --- | --- |
| Job stuck after a crash, retry or idempotency gap, even if slowness triggers it | Async reliability |
| No tracing, health check, or alert where one is needed | Operations readiness |
| UI shows stale or wrong state, or allows a double submit (a control that is right but slow stays here) | Frontend state & interaction |
| Report generation, voter imports, or anything else that runs on the report server | Report server performance |
| Response includes fields the user should not see | PII & data exposure |
| Duplicate code with no measurable cost | Architecture & maintainability |

## Not a finding examples

- `findMany` without `take` on a table with a small natural bound (terms, election dates, offices).
- Sequential awaits where the second query needs the first one's result.
- Missing `useMemo` or `memo` without a measured slow render.
- A sequential scan over a small table, or where the query returns most of the rows.
- An index proposal without a plan that shows the query needs it.

## Final checklist

- [ ] Every finding is labelled measured (field), measured (lab), or inferred, and no inferred finding is
      High.
- [ ] Every measured number has a source, conditions, and sample size.
- [ ] Basis lists the measurement sources used and the ones that were unavailable.
- [ ] Basis gives the row counts of the large tables that the findings assume.
- [ ] The Journeys table is present. Each journey names the layer that holds most of its wait, and has a
      finding or an Already good entry.
- [ ] Each database finding on a UI path names the journey it slows.
- [ ] No voter data, user identity, or literal trace parameter appears in the deliverable.
- [ ] Cross-vector items are deferred per the table above.
