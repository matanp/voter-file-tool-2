# Whole-App Report Server Performance Review

## Basis
- **Branch:** `feat/report-server-performance-vector` · **Commit:** `55fa8900` (`5fdbba64` after a history rewrite; same code) · **Date:** 2026-12-20 · **Model:** `claude-opus-5-5`
- **Deliverable:** `docs/WHOLE_APP_REPORT_SERVER_PERFORMANCE_REVIEW_claude-opus-5-5_2026-12-20.md`
- **Review run:** `.review/runs/WHOLE_APP_REPORT_SERVER_PERFORMANCE_REVIEW_claude-opus-5-5_2026-12-20-55fa8900`
- **Product files:** 512 · **checksum:** `fe9dd04348cfd6c6976993a1b063b0a602d0c35511ea1a54878971d4e77f4ea8` · **algorithm:** sha256
- **Inventory:** `pnpm review:freeze report-server-performance` · **Scan profile:** `report-server-performance`
- **Methodology:** `docs/review/WHOLE_APP_REPORT_SERVER_PERFORMANCE_REVIEW_METHODOLOGY.md`
- **Out of date since:** this describes the code of 2026-12-20, and those two commits are no longer in the branch's history. By 2026-12-24 `main` had changed what
  finding 7 measured (`withPage` waits for the load event, not `networkidle0`), Puppeteer's pinned Chrome (160, not 131), both trust-boundary notes
  (`/start-job` checks a signature, and imports and absentee reports need Admin), and the import's download stream (a failed download now fails the import).
  Other statements weren't rechecked. The lab now runs the pinned Chrome and guards full-size imports (B1, B2).
- **Axis:** wait from request to finished report, delay to other jobs, and memory headroom on the report server: queueing, fetch breadth, blocking work, PDF and XLSX memory, imports

**Sources used**

- **Code traces of every job type.** Four tracers read code in parallel, one per group: committee PDFs and the PDF pipeline; weights, vacancy, changes and outcomes; voter list, absentee and the request path; import and eligibility. Their notes, the scans and the report matrix are in the run directory.
- **Lab (perf-report-server.sh).**
  - Setup: compiled server with production's node flags (384 MB heap), Linux arm64 container with 2 CPUs and 3,000 MB, 50 ms of added database delay (measured round trip 52–59 ms).
  - Data: 495,049 voters, 659 committees, 1,423 active members.
  - Runs: 5 measured runs per case after a discarded warm-up, unless a finding says otherwise.
  - Host load: the host was 60–81% idle until about 20:36 UTC. After that another session loaded data into the same Postgres, and the host was 9–57% idle. Absentee and import timings come from that busy period and are marked. Memory results are usable either way.
  - Raw output: the run's perf-report-server folder (single.txt, overlap.txt, repro.txt, absimp.txt, results.jsonl, server.log).
- **Pinned Chrome check.**
  - Puppeteer's pinned Chrome 131.0.6778.204, the build production runs, on macOS with the production launch flags.
  - A synthetic page whose stylesheet is served by the same node process. The lab's Debian Chromium 156 was tested the same way inside the lab image.
  - Script and results: pinned-chrome-idle-test.cjs and pinned-chrome-results.txt in the same folder.
- **Box and field evidence from tickets.**
  - report-server-provisioning ticket 24: box runs `20261121T022842Z-ryqmd4`, `20261121T054923Z-rlnrq2`, `20261122T042305Z-zrq5wq`, and the 2026-11-22 production smoke test.
  - Ticket 11: real 17,000-row exports after the heap cap.
  - The February 2025 bulk-save doc: import batch times from the server's logs.
- **Two blind reviews of the draft findings,** one for memory and one for PDFs. Their notes are in the run directory. They downgraded two findings, merged one, dropped one, and corrected several numbers.

**Unavailable**

- **Production job times (`Report` table).** Asked for and not received during the run, so no finding is **measured (field)**.
- **A new box run.** Not requested. No High finding depends on one.
- **Real absentee files.** Row counts unknown (ticket 08).
- **Production's committee and membership counts.** Assumed equal to the local copy, which may lag.

**Sizes assumed:**

- Countywide reports: 659 EDs and 1,423 active members. A fully seated county is 2,636 members, at 4 per ED.
- Voter list: 20,000 rows, `MAX_RECORDS_FOR_EXPORT`.
- Absentee files: up to the 50 MB upload limit in `apps/frontend/src/app/api/getCsvUploadUrl/route.ts`.
- Voter import: about 495,000 rows.

## At a glance

| # | Finding | Severity | Blast | Evidence | Opportunity |
|---|---------|----------|-------|----------|-------------|
| 1 | An absentee file of 50,000 rows kills the server | High | medium | measured (lab) | Stream the CSV; keep only used columns |
| 2 | The countywide sign-in sheet prints unsliced and fills the box | Medium | medium | measured (lab) | Slice it like committee reports |
| 3 | A full voter-list export keeps node over PM2's limit | Medium | medium | measured (lab) | Write the sheet in parts; select chosen columns |
| 4 | An import beside a report needs more RAM than the box has | Medium | medium | measured (lab) | Measure resident memory on the box |
| 5 | Changes and outcomes PDFs have no page cap | Medium | small | inferred | Slice or cap them like committee reports |
| 6 | XLSX and CSV work blocks the server for 2–5 s | Low | medium | measured (lab) | Yield between row chunks |
| 7 | Every Chrome launch waits for network idle | Low | medium | measured (lab) | Wait for `load` after a fidelity check |
| 8 | Import batches pay for archive inserts and full-row reads | Low | small | measured (lab) | Select 3 columns; overlap independent steps |

**Counts:** 8 findings · 3 backlog-only notes

## Jobs

PDF times and memory are lab medians at today's data size. "Needed" is the memory the server and Chrome can't give back,
judged against about 700 MB on the box.

| Job | Size used | Slowest stage | Measured wait (lab) | Peak memory needed (lab) | Finding |
|---|---|---|---|---|---|
| Committee roster PDF, countywide | 1,423 members, 4 slices | Render: setContent, 5.9–7.1 s in total | 10.3 s (9.6–10.7) | 421 MB | 7; Already good |
| LD committees PDF | same, 4 slices | Render: setContent | 11.1 s (10.0–11.2) | 455 MB | 7; Already good |
| Committee roster PDF, one town | GREECE | Render: setContent 1.8 s | 2.5 s | 227 MB | 7 |
| Committee roster / LD XLSX | countywide | Fetch: 0.4 s | 0.5–0.6 s | 178–185 MB | Already good |
| Sign-in sheet PDF, countywide | 1,423 members, one print, 4.2 MB | Render: setContent and print, 2.9 s | 4.4 s | 691 MB (max 698) | 2 |
| Sign-in sheet PDF, one town | GREECE | Render | 2.6 s | 257 MB | 7 |
| Designation weight summary | countywide | Render 1.7 s (PDF); fetch 0.5 s (XLSX) | 3.6 s PDF / 0.6 s XLSX | 473 / 178 MB | Not a finding |
| Vacancy report | countywide, all | Render (PDF); fetch (XLSX) | 3.3 s / 0.6 s | 401 / 176 MB | Not a finding |
| Changes report | countywide, one year | Render (PDF); fetch 0.4 s (XLSX) | 3.8 s / 0.4 s | 544 / 170 MB | 5 |
| Petition outcomes | countywide (almost no rows locally) | Render | 2.3 s / 0.2 s | 205 / 84 MB | 5 (judged from code) |
| Designating petition PDF | 25 sheets | Render | 2.4 s | 275 MB | Already good |
| Voter list XLSX | 20,000 rows, 39 of 44 columns | Build: 2.1–2.6 s blocking | 3.3–3.9 s | 670–885 MB; node 735–951 MB | 3, 6 |
| Absentee XLSX | 20,000 / 40,000 rows (busy host) | Build: CSV load 1.2–3.2 s blocking | 1.8 s / 2.5–4.3 s | 295 / 445 MB; dies at 50,000 | 1, 6 |
| Voter import | 50,000 rows / full 495,049 (warm-up run) | Archive inserts and batch round trips | 27–34 s / about 4.5 min (busy host) | 619–638 MB; node 684–689 MB | 4, 8 |
| Eligibility flagging | whole active term | Membership fetch 0.24 s | 0.8 s alone, 1.4–2.4 s after an import | 106 MB | Already good |

## Subsystem map

| Area | Files | What matters for this axis |
|---|---|---|
| Queue and dispatch | `apps/report-server/src/index.ts`, `apps/report-server/src/jobOrchestration.ts` | Two slots shared by every job type, FIFO; a one-thread server that also serves Chrome's stylesheet |
| PDF pipeline | `apps/report-server/src/utils.ts`, `apps/report-server/src/pdfMerge.ts` | A fresh Chrome per print, network-idle wait, slicing for committee reports only |
| Committee-family fetches | `apps/report-server/src/committeeMappingHelpers.ts`, `apps/report-server/src/signInSheetHelpers.ts` | A constant number of queries per job; payload bounded by members |
| XLSX | `apps/report-server/src/xlsxGenerator.ts`, `apps/report-server/src/utils/xlsxUtils.ts` | Whole workbook built synchronously in memory |
| Absentee | `apps/report-server/src/reportProcessors/absentee/AbsenteeDataLoader.ts`, `apps/report-server/src/utils/csvProcessor.ts` | Whole file parsed into rows, synchronously |
| Import and eligibility | `packages/voter-import-processor/src/parseVoterFile.ts`, `packages/voter-import-processor/src/voterRecordProcessor.ts`, `packages/shared-prisma/src/boeEligibilityFlagging.ts` | Streamed file, 5,000-row batches, 5 steps per batch |
| Request and delivery | `apps/frontend/src/app/api/generateReport/route.ts`, `apps/frontend/src/app/api/reportComplete/route.ts`, `apps/report-server/src/webhookUtils.ts` | Little added wait; the callback holds the slot until it returns |

## Findings

### 1. An absentee file of 50,000 rows kills the server
**Severity: High · Blast radius: medium · Evidence: measured (lab)**

**What & where.** `apps/report-server/src/reportProcessors/absentee/AbsenteeDataLoader.ts` reads the whole file. `apps/report-server/src/utils/csvProcessor.ts` parses
all 65 columns into one set of rows and copies them into a second, in one synchronous call. The calculator reads about 10 columns.

**Why it hurts.**
- When node hits the heap limit, the process aborts. Every running and queued job is lost with it: ticket 25 covers that loss for restarts, and the frontend leaves those reports in `PROCESSING`.
- The file that does it is well within what the app accepts: about 21 MB, against the 50 MB limit in `apps/frontend/src/app/api/getCsvUploadUrl/route.ts`.

**Opportunity.** Stream the parse and keep only the columns the statistics read, as ticket 34 already proposes.

**Evidence.**
- Lab: synthetic rows with the real 65 headers, 3 in 5 columns filled, 50 ms delay.
- 20,000 rows: needed 295 MB, 2 runs.
- 40,000 rows: needed 443–451 MB, node 501–526 MB, 8 runs.
- 50,000, 65,000, 80,000 and 110,000 rows: the server died of `SIGABRT` with "JavaScript heap out of memory" on the first job each time.
- This is the existing ticket report-server-provisioning/34. The lab lowers its limit:
  - 34 says a 50,000-row file at this fill passes. In the lab, under the real server and Node 22 on Linux, it aborts. The ceiling at 3 in 5 fill is between 40,000 and 50,000 rows.
  - How many rows real absentee files have is still unknown (ticket 08).

### 2. The countywide sign-in sheet prints unsliced and fills the box
**Severity: Medium · Blast radius: medium · Evidence: measured (lab)**

**What & where.**
- `apps/report-server/src/index.ts` passes the sign-in sheet to `generatePDFAndUpload` in `apps/report-server/src/utils.ts` as one HTML string. Only committee rosters and LD reports are sliced and capped at 300 pages.
- The sheet fits 8 members per page (7 on the first), so it grows linearly with members (`apps/report-server/src/components/SignInSheet.tsx`).
- Countywide is Admin-only, and it is the default scope for Admins (`apps/frontend/src/components/reports/ScopedReportForm.tsx`).

**Why it hurts.**
- Alone, at today's 1,423 members, it needs about the whole box: 691 MB median, max 698, against about 700 MB.
- With any second PDF in the other slot, the box has to swap. On the box, the earlier large single prints swapped hard and slowed several-fold (ticket 24).
- A fully seated county (2,636 members) would print about 1.85× as many pages. Its memory need is extrapolated, not measured: about 0.85–1.1 GB (inferred).

**Opportunity.** Print it in slices with a fresh Chrome per slice, as committee reports already do.

**Evidence.** Lab, 50 ms delay, 5 runs unless noted:

| Case | Needed (median, max) | Over the box's ~700 MB |
|---|---|---|
| Countywide sign-in alone (17 runs) | 688–691 MB (max 699) | about 0 |
| Countywide sign-in + countywide roster | 879 MB (884) | about 180 MB |
| Two countywide sign-in sheets | 1,081 MB (1,127) | about 380–430 MB |
| Countywide roster + LD (both sliced) | 631 MB (637) | none |

- **Two sliced reports at once fit.** That answers ticket 24's open question ("two sliced reports at once have not been measured").
- **Every overrun includes the unsliced sign-in sheet.** That is why this finding is about the sign-in sheet rather than about two PDFs at once.
- **The box hasn't measured this case.** That keeps it at Medium.

### 3. A full voter-list export keeps node over PM2's limit
**Severity: Medium · Blast radius: medium · Evidence: measured (lab)**

**What & where.**
- `fetchVoterRecords` in `apps/report-server/src/index.ts` loads every column of up to 20,000 voters, plus a count query used only for a log line.
- The rows are converted, then `apps/report-server/src/xlsxGenerator.ts` and `apps/report-server/src/utils/xlsxUtils.ts` build the whole workbook in memory in one synchronous pass.
- The form (`apps/frontend/src/app/voter-list-reports/VoterListReportForm.tsx`) allows a search of up to 20,000 matches, so the measured size is reachable.

**Why it hurts.**
- PM2 restarts the server when node's resident memory is over 700 MB at one of its checks, every 30 s (ecosystem.config.js; the interval is from memory of PM2, unpinned on the box). A restart loses every queued job (ticket 25).
- In the lab, one export with all 39 columns held 735–951 MB resident. On the 945 MB box this either trips PM2 or swaps out other processes.

**Opportunity.** Build the sheet from the selected columns in parts, and drop the count query.

**Evidence.** Lab, 20,000 rows, a party filter, 39 of 44 columns, 50 ms delay:

| What | Result |
|---|---|
| Resident memory, 13 runs | 735–951 MB, heap 253–294 MB at the end (cap 384) |
| Second export on a fresh server, 3 tries | Peaks 735, 869 and 860 MB; still over 700 MB 1 ms, 15.8 s and 0 ms after the job |
| 1,000 MB container, 3 runs | 682, 694 and 839 MB; over the limit 31.9 s after the series |
| Two exports at once | 913–1,030 MB resident |

**Why this is Medium, not High.**
- The rubric's line is over the limit for 15 s in all. That was met in some runs, not all.
- Ticket 11 records several real 17,000-row exports with every field, with 0 PM2 restarts and no OOM kills afterwards. That is a field signal from too few jobs to settle it.
- No memory fix has gone in since.

**Root cause.**
- Ticket 11 chose 700M from a synthetic benchmark (510–585 MiB peak) that, by its own note, left out Prisma's native memory.
- The lab's idle node is about 150 MB. No idle figure exists for the box (ticket 08 step 1 is open), so the box's resident peak (VmHWM) for this export is the measurement that would settle it.

### 4. An import beside a report needs more RAM than the box has
**Severity: Medium · Blast radius: medium · Evidence: measured (lab)**

**What & where.** `packages/voter-import-processor/src/voterRecordProcessor.ts` saves in 5,000-row batches through Prisma, and the import holds
one of the two slots for its whole length (`apps/report-server/src/index.ts`).

**Why it hurts.**
- An import alone leaves node at 684–689 MB resident, just under PM2's 700 MB. About 545 MB of that is outside the JavaScript heap (heap about 141 MB), most likely Prisma's engine.
- Any report beside it pushes the server and Chrome together past the box's RAM. A yearly import isn't routine, but the reports that run during its minutes are.

**Opportunity.** Measure node's resident memory on the box during a real import, then cap Prisma's memory or the batch size if it holds.

**Evidence.** Lab, 50 ms delay, busy host:

| Run | Time | Memory |
|---|---|---|
| 50,000 rows, 2 runs | 27–34 s | needed 619–638 MB, node 684–689 MB |
| 150,000 rows beside a voter list, 1 run | 79 s | needed 952 MB, node 974 MB |
| Full file, 495,049 rows, warm-up beside four town reports | about 4.5 min, 100 batches at about 2.7 s | needed 791 MB, node 686 MB |

- **Memory didn't grow with size:** about 690 MB at 50,000 and at 265,000 rows. It is a high-water mark, not a leak.
- **The town reports behind the import ran normally in the free slot.** Their only wait was each other (3.4, 7.1 and 10.2 s), so holding a slot did no measurable harm here.
- **The full-size measured run didn't finish.** Docker's VM ran out of memory and killed the shared Postgres's process (B2). The figures above come from the warm-up, read from server.log.
- **Field estimate (inferred):** the February 2025 server logs give 2.8–10.4 s per batch, which is about 4.6–17 min for a full file on older code.

### 5. Changes and outcomes PDFs have no page cap
**Severity: Medium · Blast radius: small · Evidence: inferred**

**What & where.** `apps/report-server/src/index.ts` sends the changes and petition-outcomes PDFs to `generatePDFAndUpload` in `apps/report-server/src/utils.ts` as one HTML
string, with no slicing and no page limit. Their rows come from `apps/report-server/src/committeeMappingHelpers.ts`.

**Why it hurts.**
- Cost grows with the rows in the chosen date range. A range that includes a term's initial load lists nearly every membership, possibly several rows each: up to about 5,000 rows (inferred from the code).
- Today's one-year countywide changes PDF already needs 544 MB.
- A range like that would put one print where the countywide sign-in sheet is, or past it (finding 2).

**Opportunity.** Use the committee reports' slicing or page cap for these two, or default large ranges to XLSX.

**Evidence.**
- Code: one HTML string per report, with no cap on rows or pages.
- Lab: today's countywide one-year changes PDF (3.0 MB output) needed 544 MB, 5 runs.
- The local data has almost no petition outcomes, so that report is judged by its code.
- Weights and vacancy print one row per committee, so they don't grow with members. They are not part of this finding.

### 6. XLSX and CSV work blocks the server for 2–5 s
**Severity: Low · Blast radius: medium · Evidence: measured (lab)**

**What & where.**
- The voter-list workbook is built and written in `apps/report-server/src/utils/xlsxUtils.ts`, called from `apps/report-server/src/xlsxGenerator.ts`, in synchronous passes.
- The absentee CSV is parsed in one call in `apps/report-server/src/utils/csvProcessor.ts`.

**Why it hurts.** While the thread is blocked:
- `/start-job` can't answer.
- The other job stops: its database results and Chrome's events wait.
- Any Chrome loading the report stylesheet from this server waits too.

**Opportunity.** Build and parse in row chunks, yielding between them.

**Evidence.** Lab, 50 ms delay:

| Case | Server blocked for |
|---|---|
| One voter-list export | 2.3–2.9 s |
| Two voter-list exports at once | 4.9–5.2 s |
| A 40,000-row absentee CSV | 2.5–4.6 s (busy host) |

Effect on the job beside it:
- A town roster's `setContent` grew from 1.8 s to 2.9 s.
- A countywide roster behind three exports took 14.0 s instead of 10.3 s.
- Both are well under the 60 s line, so Low.

### 7. Every Chrome launch waits for network idle
**Severity: Low · Blast radius: medium · Evidence: measured (lab)**

**What & where.** `withPage` in `apps/report-server/src/utils.ts` calls `page.setContent(html, { waitUntil: 'networkidle0' })` for every print and
every slice. The only thing the page loads is the stylesheet in its head. The CSS has no fonts or images, and the petition fit
script is inline and runs before `load`.

**Why it hurts.** Each launch waits for Chrome's network-idle window after the page has already loaded. A countywide roster or LD report launches Chrome 4 times.

**Opportunity.** Wait for `load` instead, after a pdf-validation run confirms the output is unchanged.

**Evidence.**

| Where | `networkidle0` per launch | `load` per launch |
|---|---|---|
| Pinned Chrome 131 on the Mac, 10 runs each, 500 and 3,000 rows | 0.56–0.84 s (median about 0.82 s) | 0.004–0.2 s |
| Lab's Chromium 156 | about 1.75 s | not measured |

- **Lab's Chromium 156:** the four countywide slices sum to 5.9–7.1 s of a 9.6–11.2 s job. That build isn't production's, so this figure doesn't carry over.
- **On production's build the saving is about 3 s** on a 4-slice countywide report (11–13 s in the 2026-11-22 production smoke test, ticket 24). That is below the 5 s line, so Low.
- **Not a recorded decision.** The setting dates from the first version, and no ticket records it as a choice.

### 8. Import batches pay for archive inserts and full-row reads
**Severity: Low · Blast radius: small · Evidence: measured (lab)**

**What & where.** For each 5,000-row batch, `packages/voter-import-processor/src/voterRecordProcessor.ts` runs five steps one after another:
1. Archives the previous versions (`VoterRecordArchive.createMany`, which Prisma splits into several INSERTs).
2. Reads the existing rows with all 44 columns, though it uses 3.
3. Updates in one raw statement.
4. Creates new rows.
5. Saves dropdowns.

**Why it hurts.** Each batch's round trips run one after another. Across about 100 batches, that sets how long the import holds a slot (finding 4).

**Opportunity.** Select the 3 columns the comparison uses, and run the archive insert and the read side by side, as the February 2025 bulk-save doc proposes.

**Evidence.**
- Lab, 50,000 rows, 50 ms delay, busy host: the archive inserts were 16.0 s of 27.3 s of bulk save, but `pg_stat_statements` shows only about 3.6 s of database time per run. The rest is round trips through the delay.
- The lab's archive table is small, so production's cost per insert is likely higher. The February 2025 field figures (2.8–10.4 s per batch, on older code) are the better guide.
- The import runs once a year, so Low.

## Already good

- **Committee rosters and LD reports are sliced.**
  - Countywide, each prints in 4 slices and needs 421–455 MB.
  - Two at once need 631 MB, under the box's ~700 MB.
  - The merge's synchronous part is 0.4–0.6 s.
  - Ticket 24's slicing works as intended.
- **Every committee-family XLSX export is small.** 0.2–0.6 s and under 200 MB. Weights, vacancy, changes and outcomes each run a constant 4–7 queries, with no query per committee.
- **Eligibility flagging is cheap.**
  - 0.8 s and 106 MB alone, 1.4–2.4 s as an import's follow-up.
  - The daily re-scan can't hold a slot for long.
- **The import streams its file.**
  - Memory is flat from 50,000 to 265,000 rows.
  - Reports queued behind an import ran normally in the free slot.
- **The designating petition is capped at 25 sheets** and needs 275 MB.
- **The request path adds little.** Validation and queueing take a few milliseconds, and the callback took 5–65 ms in the lab.

## Backlog-only notes

### B1. The lab's Chromium hangs where production's Chrome doesn't
**What & where.** In the lab, a countywide sign-in sheet beside a voter-list export timed out at 120 s in
`page.setContent` (`apps/report-server/src/utils.ts`):

| Lab case | Timed out |
|---|---|
| Sign-in sheet beside a voter-list export | 14 of 25 runs |
| Sign-in sheet alone | 0 of 17 |
| Same pair in a 6,000 MB container | 5 of 8 |

The synthetic test shows why:
- Debian Chromium 156, the lab's build, hangs 4 times in 4 when node's thread is blocked just before `setContent`. Its one-time network-idle signal appears to fire for the blank page and never again.
- Puppeteer's pinned Chrome 131 and headless-shell 131 never hung, in 60 and 36 tries.

**Why defer.** Production runs the pinned 131, so this is a lab defect, not a product failure. The trigger does exist in production (two slots, plus an export that blocks for about 2.5 s). A Puppeteer upgrade that brings a newer Chrome would expose it.

**Future direction.** Run the lab on a Chrome build that matches production. Re-run this pair whenever Puppeteer's Chrome changes. Finding 7 would remove the wait entirely.

### B2. A full-size lab import can crash the shared Postgres
**What & where.**
- The methodology's full import (`run --runs 1 --rows 500000 import`) runs a full warm-up import and then a second import.
- During the second one, Docker's VM ran out of memory. The kernel killed the Postgres process serving the import's batch read: signal 9, and Docker reports `OOMKilled`.
- Postgres then restarted every connection to every database in the shared container and recovered in about 4 s.
- The lab container itself was capped at 3,000 MB, so the pressure came from the whole VM, including other work.

**Why defer.** A harness problem, not a product one.

**Future direction.** Run the full import once with `--runs 1 --no-warmup`, or with a lower `PERF_MEMORY_MB`, and check the VM's free memory first.

### B3. The "jobs ahead" count leaves out running jobs
**What & where.** `/start-job` in `apps/report-server/src/index.ts` returns `q.length()`, which counts only waiting jobs. The first job to wait is therefore told 0 are ahead. No UI shows the number today.

**Why defer.** Nothing a user sees depends on it.

**Future direction.** Count running jobs too, if the number is ever shown.

## Not a finding

- **Over-fetch in committee-family fetches.**
  - Weights and vacancy load every voter column for each member and read none.
  - Town-scoped changes and outcomes load the whole county, then filter in JavaScript; the `committeeWhere` they build is unused.
  - All of it is bounded by about 2,600 members. Fetches took 0.4–0.8 s at 50 ms delay, so it is real but small.
- **Two sliced PDFs at once.** 631 MB, within the box (see Already good).
- **The voter-list count query.** 131–255 ms. Removing it belongs with finding 3, not on its own.
- **Chrome launches per slice.** 0.15–0.3 s each in the lab. This is the cost of a measured decision (ticket 24).
- **Eligibility's full scan of voters.** 0.1–0.6 s in the lab.

## Cross-vector routing

These came up while tracing. They were not checked in depth here.

- **Trust boundary.**
  - `apps/frontend/src/app/api/generateReport/route.ts` requires only RequestAccess and has no Admin check for voter imports or absentee reports. The upload-URL routes do require Admin.
  - `/start-job` in `apps/report-server/src/index.ts` doesn't verify the signature the frontend sends.
- **Async reliability.**
  - `browser.close()` and the completion callback in `apps/report-server/src/webhookUtils.ts` have no time limit, so either can hold a slot indefinitely.
  - The import's download stream in `packages/voter-import-processor/src/parseVoterFile.ts` has no error handler. A dropped download may crash the server or leave the import never finishing.
  - Overlapping imports share one module-level dropdown list.
- **Domain invariants.**
  - The petition outcomes report appears to list lost and tied candidates twice. Two queries in `apps/report-server/src/committeeMappingHelpers.ts` both return them.
  - The vacancy XLSX has no town or LD column, so ED numbers repeat across towns.

## Plan of action

Score: impact × reward × urgency, 1 to 5 each. Lanes don't share files, unless a lane says otherwise.

### Lane A: Absentee loader (`apps/report-server/src/utils/csvProcessor.ts`, `apps/report-server/src/reportProcessors/absentee/AbsenteeDataLoader.ts`)
| Item | Finding | Impact | Reward | Urgency | Score |
|---|---|---|---|---|---|
| Stream the parse and keep only read columns (ticket 34; do with simplification-review-2026-12/17) | 1, 6 | 5 | 4 | 4 | 80 |

### Lane B: PDF pipeline (`apps/report-server/src/utils.ts`, the sign-in, changes and outcomes components)
| Item | Finding | Impact | Reward | Urgency | Score |
|---|---|---|---|---|---|
| Slice the sign-in sheet as committee reports are sliced | 2 | 4 | 4 | 3 | 48 |
| Slice or cap the changes and outcomes PDFs | 5 | 3 | 3 | 2 | 18 |
| `load` instead of `networkidle0`, gated by a pdf-validation run | 7, B1 | 2 | 4 | 2 | 16 |

Do these in this order, in one branch. All three touch `generatePDFAndUpload`.

### Lane C: Voter-list export (`apps/report-server/src/index.ts`, `apps/report-server/src/xlsxGenerator.ts`, `apps/report-server/src/utils/xlsxUtils.ts`)
| Item | Finding | Impact | Reward | Urgency | Score |
|---|---|---|---|---|---|
| Measure VmHWM of a real full export on the box (ticket 08 step 4) | 3 | 4 | 5 | 4 | 80 |
| Select chosen columns, drop the count, build in chunks | 3, 6 | 4 | 3 | 3 | 36 |

Lane C touches `index.ts`. Coordinate with Lane B only if B changes how `index.ts` calls the sign-in sheet.

### Lane D: Import (`packages/voter-import-processor/src/voterRecordProcessor.ts`)
| Item | Finding | Impact | Reward | Urgency | Score |
|---|---|---|---|---|---|
| Measure node RSS on the box during a real import | 4 | 3 | 4 | 2 | 24 |
| Select 3 columns; run the archive insert and the read together | 8 | 2 | 3 | 1 | 6 |

### Lane E: Lab (perf-report-server harness, outside product code)
| Item | Finding | Impact | Reward | Urgency | Score |
|---|---|---|---|---|---|
| Run the pinned Chrome build in the lab; guard the full import (B1, B2) | B1, B2 | 3 | 4 | 3 | 36 |

Ticket 25 (restarts lose jobs) is the shared backstop for findings 1, 3 and 4. It belongs to async reliability.
