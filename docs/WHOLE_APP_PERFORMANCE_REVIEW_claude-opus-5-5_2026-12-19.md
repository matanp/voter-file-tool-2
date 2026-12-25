# Whole-App Performance Review

## Basis

- **Branch:** `feat/performance-review-vector` · **Commit:** `84a2f1ac` · **Date:** 2026-12-19 · **Model:** `claude-opus-5-5`
- **Since then:** a rebase replaced that commit, so it isn't in the branch's history, and some files named here have been moved or removed. Paths and line references are as of 2026-12-19.
- **Deliverable:** `docs/WHOLE_APP_PERFORMANCE_REVIEW_claude-opus-5-5_2026-12-19.md`
- **Review run:** `.review/runs/WHOLE_APP_PERFORMANCE_REVIEW_claude-opus-5-5_2026-12-19-84a2f1ac`
- **Product files:** 512 · **checksum:** `fe9dd04348cfd6c6976993a1b063b0a602d0c35511ea1a54878971d4e77f4ea8` · **algorithm:** sha256
- **Inventory:** `pnpm review:freeze performance` · **Scan profile:** performance-scale
- **Axis:** user-visible wait in the UI and its causes down to the database: page load, interaction delay, waterfalls, render cost, query shape, N+1, and over-fetching; then report memory and import batching.

**Sources used**

- **PostHog, 30 days to 2026-12-19:** page-load and interaction vitals and events, test accounts filtered out.
- **Sentry, production, 30 days to 2026-12-19:** server times, and browser times for page loads and requests. These include maintainer and test use.
- **Lab:** a production build on a local database, driven by a script in headless Chrome on an Apple-silicon Mac. Unless stated, each number is the median of at least 5 runs after one discarded warm-up, on a first visit with an empty cache. The scripts waited for an idle CPU; most also repeated busy runs, up to a limit.
- **Local query plans:** five runs each, mostly from memory.

**Lab conditions**

- **Unthrottled:** the Mac as it is.
- **Throttled:** 4× CPU slowdown, 10 Mbps, 40 ms latency.
- **Throttled + 17 ms:** the same, with about 17 ms added to each database round trip.

**What the 17 ms stands for.** A local database hides the time queries spend crossing the network, so a proxy added it back. Warm production medians imply about 15–18 ms per round trip on five routes (meeting list, committee detail, member search, session, add a member) and 20–28 ms on four others (accept, roster, eligibility, submit a candidate). It stands for all production overhead per query, not network time alone. Results that depend on it are estimates, and low for some routes.

**Large tables in the lab:** VoterRecord 495,049 rows; AuditLog 8,351 at the start, about 9,600 by the end; Seat 4,528; CommitteeMembership 2,925; EligibilityFlag 1,426; CommitteeList 1,133, of which 659 are in the active term.

**Unavailable or limited**

- Sentry has no database or file-storage timings, so production time can't be split into its causes.
- Most field data predates #221, which moved the first `/committees` view to the server on 2026-12-19.
- PostHog counts a `/committees` view on every selection, tab and filter change, so views overstate page loads.
- The production number of pending submissions, size of absentee files, and frequency of filter clearing are unknown.
- The lab has no file storage, live report server or analytics, so report generation, `/reports` file checks and the cost of session recording weren't measured.

## At a glance

| # | Finding | Severity | Blast | Evidence | Opportunity |
|---|---------|----------|-------|----------|-------------|
| 1 | `/committees` renders all 659 rows at once | Medium | small | measured (lab) | Render only the rows on screen |
| 2 | Adding a member waits for 13 to about 30 database steps in a row | Medium | medium | measured (field) | Combine checks; store the import version |
| 3 | Controls and content wait for all JavaScript | Medium | medium | measured (lab) | Send first content from the server |
| 4 | Selecting a committee runs about 12 database steps every time | Medium | small | measured (field) | Shorten the chain; reuse recent committees |
| 5 | Some production requests take seconds, probably from cold starts | Medium | large | measured (field) | Less start-up work; fewer first-view requests |
| 6 | Confirming about 10 submissions at once can time out | Medium | small | measured (lab) | Check before the transaction; cap the batch |
| 7 | Opening the petition outcome committee list freezes the page | Medium | small | measured (lab) | Searchable or windowed list |
| 8 | A large absentee file can crash the report server | Medium | medium | measured (lab) | Count rows while streaming |
| 9 | Changing max seats runs about 1,300 queries in one transaction | Medium | small | measured (lab) | Write weights in one statement |
| 10 | An unused crypto library ships on every page | Low | large | measured (lab) | Keep it out of the browser bundle |
| 11 | Voter search scans the table twice; Load More repeats both | Low | small | measured (lab) | Skip the repeat count; show progress |
| 12 | Home and report form pages give no sign that they are loading | Low | medium | measured (lab) | Add loading states |

**Counts:** 12 findings · 6 backlog-only notes

**#221 fixed how `/committees` loads.** Its main content now shows in 680 ms for an Admin and 516 ms for a Leader, throttled. The findings below about that page cover what remains: using it, saving changes, and the gap before rows respond.

**No finding is High.** These numbers reach a High line, and none is firm enough:

- **Clearing a `/committees` filter** takes 776–792 ms throttled, but field INP p75 for the page is 232 ms (41 readings), and nothing shows how often people clear one (finding 1).
- **Opening the petition outcome list** takes 552 ms throttled, on a page with 5 or fewer views in 30 days (finding 7).
- **Two server p95s are over 2 s:** member search (2,152 ms, 36 calls) and `/admin/weighted-table` (2,370 ms, 70 calls; 4,000 ms for its 21 real page renders). Each rests on a few slow calls with typical times far lower (finding 5).
- **`/committees` LCP p75 is 4,064 ms in the field** (30 readings, 10 people), mostly from before #221. Sentry's p75 was 3,628 ms over 30 days (53 loads) and 1,410 ms in the last 24 hours (14 loads).
- **Confirming a batch of submissions** takes 2.9 s for five and 4.5 s for eight, and ten time out, but only with 17 ms added per round trip, which is an estimate of production's delay (finding 6).
- **Changing max seats** takes 25.0 s with the same added delay, and 1.0 s without it. It's a rarely used setting (finding 9).
- **The missing-committees list** takes about 2.5 s in production, from 2 calls, and only one card on a setup page waits for it (B4).

## Plan of action

**This is a snapshot from 2026-12-20.** Tickets, blockers and PR states have changed since; the tracker is current. Two tickets that were finished by
2026-12-24 are left out (invite tokens in telemetry, and the empty message on eligibility flags).

26 open tickets in six lanes. Lanes don't share files, so they can run at the same time; inside a lane, work top to bottom. Tickets are in the private tracker.

**Score = impact × reward × urgency,** each from 1 to 5. These are judgements based on the evidence in this review, not measurements.

- **Impact:** how much the problem hurts today, by how many people meet it, how often, and how badly.
- **Reward:** how much the fix removes for the work and risk it takes. A 5 is a small, safe change that removes most of it.
- **Urgency:** what waiting costs. A 5 blocks other work or loses something every day.

**Start with lanes A, B and C.** They hold the five highest scores. D, E and F can follow, or fill spare capacity.

**Highest scores:** page-performance/03 (80); page-performance/11, 06 and 10 (60 each); page-performance/07 (40).

**Why the region change scores high.** Functions run in Virginia and the database is in Ohio, so every step crosses between them. An earlier ticket estimated about 10 ms per step and a 40 ms gain, from requests with 4 steps. Adding a member takes about 30, so it could gain several times more, and batch confirmations would have more room. This is inferred; the database timings will confirm it.

**What can't run in parallel**

- **Timing runs.** Lanes can write code together, but before-and-after measurements need a quiet machine and share one test database, so they take turns.
- **Migrations.** page-performance/10 and reports-polish/19 each add one. Merge them one at a time.
- **The region change.** Deploy it alone, or its effect can't be told apart from lane B's.
- **One check comes first.** #221 still needs its production check. It decides whether page-performance/08 can start, and it starts the clock for page-performance/05.

### Lane A: Committee workspace

Can start now. #230 makes small edits to the same files, so merge it first if it's close.

| Ticket | What it does | Finding | Impact | Reward | Urgency | Score |
|---|---|---|---|---|---|---|
| page-performance/03 | Render only the rows on screen | 1 | 5 | 4 | 4 | 80 |
| page-performance/08 | Make committee rows real links | 3 | 3 | 4 | 3 | 36 |
| page-performance/13 | Shorten the committee detail request, and reuse it | 4 | 4 | 3 | 2 | 24 |

### Lane B: Membership rules

Starts after #222, which changes the same routes. The import-version index in page-performance/10 can start now.

| Ticket | What it does | Finding | Impact | Reward | Urgency | Score |
|---|---|---|---|---|---|---|
| page-performance/11 | Stop batch confirmations from timing out | 6 | 3 | 5 | 4 | 60 |
| page-performance/10 | Shorten the add-member query chain | 2 | 5 | 4 | 3 | 60 |
| dev-environment/18 | Lint rule against queries in loops | 6, 9 | 1 | 4 | 2 | 8 |
| page-performance/16 | Set max-seat weights in one statement | 9 | 2 | 3 | 1 | 6 |

### Lane C: Production speed and telemetry

Starts after #214, which changes the Sentry setup. Database timings go first, despite a lower score, so the region change has a before and after.

| Ticket | What it does | Finding | Impact | Reward | Urgency | Score |
|---|---|---|---|---|---|---|
| page-performance/07 | Record database timings in Sentry | 5 | 2 | 4 | 5 | 40 |
| page-performance/06 | Move server functions next to the database | 2, 4, 5 | 3 | 5 | 4 | 60 |
| page-performance/05 | Re-measure web vitals, from about 26 December | 1, 3 | 2 | 4 | 3 | 24 |
| page-performance/14 | Find what makes new server instances slow | 5 | 4 | 2 | 2 | 16 |

### Lane D: Search, audit and invite

Starts after #228 (record search) and #217 (audit trail). The invite page can start now.

| Ticket | What it does | Finding | Impact | Reward | Urgency | Score |
|---|---|---|---|---|---|---|
| page-performance/12 | Send invite, audit and search content from the server | 3 | 3 | 3 | 2 | 18 |
| accessibility/16 | Show progress on Load More | 11 | 3 | 3 | 2 | 18 |
| page-performance/18 | Stop repeating the voter count on Load More | 11 | 1 | 4 | 2 | 8 |
| record-search-results/07 | Give the audit trail a stable sort | none | 1 | 5 | 1 | 5 |

### Lane E: Small page fixes

The crypto library starts after #229, and loading states after #230. The rest can start now.

| Ticket | What it does | Finding | Impact | Reward | Urgency | Score |
|---|---|---|---|---|---|---|
| page-performance/17 | Remove the crypto library from the browser | 10 | 2 | 4 | 2 | 16 |
| page-performance/19 | Add loading states to home and report forms | 12 | 2 | 4 | 2 | 16 |
| page-performance/15 | Replace the petition committee list | 7 | 1 | 3 | 2 | 6 |
| page-performance/21 | Stop scanning all voters for missing committees | B4 | 1 | 3 | 2 | 6 |
| page-performance/22 | Stop the /committee-reports jump | B6 | 1 | 4 | 1 | 4 |

### Lane F: Reports

Starts with a measurement on the server that only the maintainer can run. The report list and status messages don't need it.

| Ticket | What it does | Finding | Impact | Reward | Urgency | Score |
|---|---|---|---|---|---|---|
| report-server-provisioning/08 | Measure the report server, with a real absentee file | 8 | 2 | 4 | 3 | 24 |
| report-server-provisioning/34 | Count absentee rows while streaming | 8 | 3 | 3 | 2 | 18 |
| reports-polish/19 | Store report file sizes | B5 | 2 | 3 | 2 | 12 |
| accessibility/20 | Show report progress after queueing | B1 | 2 | 3 | 2 | 12 |
| report-server-provisioning/09 | Share one Chrome between report jobs | B3 | 2 | 3 | 2 | 12 |
| report-server-provisioning/24 | Reduce memory for the largest reports | B3 | 3 | 2 | 2 | 12 |

## Journeys

Lab times are throttled, then throttled + 17 ms. "Responds" means React has attached and a click works.

| Journey | Slowest layer | Measured wait | Finding |
|---|---|---|---|
| `/committees` first visit, Admin | Loading and running JavaScript, then the grid | Rows visible 631 / 590 ms; rows respond 1,679 / 1,737 ms | 1, 3 |
| `/committees` first visit, Leader | Loading and running JavaScript | Rows visible 505 / 479 ms; rows respond 1,259 / 1,226 ms | 3 |
| Select a committee, Admin | Grid render, then the detail request | Row highlighted 207 / 203 ms; seats shown 309 / 457 ms | 1, 4 |
| Select a committee, Leader | Detail request | Row highlighted 82 / 77 ms; seats shown 113 / 327 ms | 4 |
| Add a member, Admin | Sequential queries in the API | Open form 375 / 375 ms; find 85 / 151 ms; check eligibility 104 / 486 ms; save to closed form 465 / 1,524 ms | 1, 2 |
| Submit a candidate, Leader | Sequential queries in the API | Open form 116 / 117 ms; find 85 / 119 ms; check eligibility 102 / 321 ms; save to closed form 220 / 827 ms | 2 |
| `/recordsearch` load, search, Load More | JavaScript before the form exists | Form appears 1,193 / 1,189 ms; search 353 / 458 ms; Load More 323 / 434 ms | 3, 11 |
| `/reports` load, Admin and Leader | Loading and running JavaScript; file checks not measured | LCP 468 / 504 ms (Admin), 464 / 456 ms (Leader); responds 1,159 / 1,180 ms and 1,178 / 1,174 ms | 10, B5 |
| `/reports` to a new report form, Admin and Leader | Browser and network; not split further | 275 / 301 ms (Admin), 264 / 313 ms (Leader) | 12 |
| Home `/`, Admin and Leader | Server queries before any HTML, then JavaScript | LCP 204 / 360 ms (Admin), 208 / 336 ms (Leader); responds 1,125 / 1,280 ms and 1,129 / 1,259 ms | 10, 12 |
| `/admin/audit` load | JavaScript, then the list request | First row 1,289 / 1,306 ms | 3 |
| Accept a request; confirm a batch at a meeting | Sequential queries in the API | API time with +17 ms: accept one 605 ms; confirm eight 4.5 s; confirm ten fails at 5.1 s | 2, 6 |
| Record a petition outcome | Rendering the committee list | Open the list 552 / 552 ms | 7 |
| Open an invite, signed out | JavaScript, then the invite request | LCP 1,276 / 1,276 ms | 3 |

## Subsystem map

| Subsystem | Where the wait comes from |
|---|---|
| Committee workspace | Client render: `apps/frontend/src/app/committees/workspace/CommitteeWorkspace.tsx` |
| Membership rules | Sequential checks: `apps/frontend/src/lib/eligibility.ts` |
| Record search | Client-only form and voter scans: `apps/frontend/src/app/recordsearch/RecordsList.tsx` |
| Admin pages | Lists fetched after hydration: `apps/frontend/src/app/admin/audit/AuditTrailClient.tsx` |
| Shared packages | Server code in the browser bundle: `packages/shared-validators/src/index.ts` |
| Report server | Whole files held in memory: `apps/report-server/src/utils/csvProcessor.ts` |
| Imports | Batched; no slow path found: `packages/voter-import-processor/src/index.ts` |

## Findings

### 1. `/committees` renders all 659 rows at once
**Severity: Medium · Blast radius: small · Evidence: measured (lab)**

**What & where.** `apps/frontend/src/app/committees/workspace/CommitteeGrid.tsx` renders every committee in scope through `apps/frontend/src/components/ui/grouped-list.tsx`, with no windowing or memoization.

- **Clearing a search or filter** builds every row from scratch. `apps/frontend/src/app/committees/workspace/CommitteeGridPane.tsx` removes the grid while search results show.
- **Selecting, switching tabs and filtering** render every visible row again, because `apps/frontend/src/app/committees/workspace/CommitteeWorkspace.tsx` holds that state.
- **Opening the add form** renders the rows again and opens a modal panel, which makes the browser restyle the whole page.

**Why it hurts.** It slows an Admin's load, selection and "add a member" journeys on the busiest page. Clearing a filter freezes the page for about 0.8 s on a typical laptop. Leaders see few rows and mostly avoid the problem.

**Opportunity.** Render only the rows on screen, which reopens the workspace plan's decision not to; memoizing rows would help selection and tabs, but not clearing or loading.

**Evidence.** Interaction delay, 5 runs each:

| Action | Admin, unthrottled | Admin, throttled | Leader, throttled |
|---|---|---|---|
| Clear the ED/town filter | 192 ms | 792 ms | not measured |
| Clear the member name search | 192 ms | 776 ms | not measured |
| Open the add form | 104 ms | 360 ms | 112 ms |
| Select a committee | 64 ms | 200 ms | 80 ms |
| Switch tab | 48 ms | 144 ms | 72 ms |
| Type in the ED/town filter | 24 ms | 104 ms | not measured |

- **The cost follows the row count.** Limited to one town, clearing the name search drops from 776 ms (659 rows) to 136 ms (100 rows), selecting from 200 to 104 ms, and opening the form from 352 ms to 184 ms (171 rows).
- **Clearing is React work:** 670 ms script, 54 ms style, 71 ms layout. Opening the form is mostly not: 110 ms script, 145 ms style, 45 ms layout.
- **Repeat visits pay it too.** With all JavaScript cached, an Admin's rows respond after 1,490 ms throttled and 1,068 ms with +17 ms, against 446 and 496 ms for a Leader.
- **After an add,** refreshing the grid blocks the page for another 128 ms.
- **Field:** INP p75 is 232 ms (41 readings, 8 people).

### 2. Adding a member waits for 13 to about 30 database steps in a row
**Severity: Medium · Blast radius: medium · Evidence: measured (field)**

**What & where.** `apps/frontend/src/lib/eligibility.ts` runs its checks one after another. `apps/frontend/src/lib/eligibilityPreflight.ts` runs them when a candidate is picked. `apps/frontend/src/app/api/committee/add/route.ts`, `apps/frontend/src/app/api/committee/requestAdd/route.ts` and `apps/frontend/src/app/api/committee/handleRequest/route.ts` run them again on save, which is deliberate. One of them, `getMostRecentImportVersion` in `packages/shared-prisma/src/boeEligibilityFlagging.ts`, sorts the whole voter table to get one value that changes only on an import.

**Why it hurts.** It slows "add a member", which is done in long runs during data entry. The voter sort grows with the voter table.

**Opportunity.** Read the independent facts together, and index or store the latest import version.

**Evidence.**

| Call | Field p50 / p95 (calls) | Lab, no delay | Lab, +17 ms | Steps in a row |
|---|---|---|---|---|
| Check eligibility | 390 / 599 ms (129) | 63 ms | 284 ms | 13 |
| Add a member | 657 / 878 ms (108, one person) | 77 ms | 626 ms | about 30 |
| Submit a candidate | 652 / 817 ms (8, a signal only) | 71 ms | 430 ms | about 20 |
| Accept a request | 680 / 711 ms (3, a signal only) | 85 ms | 605 ms | about 30 |

- **In the browser,** throttled + 17 ms, an Admin waits 486 ms for the check (330–487) and 1,524 ms from "Add member" to the closed form (1,293–1,568). Of that, the save is 832 ms, the reload of the committee 284 ms, and the rest is browser work.
- **The voter sort** takes 60 ms, or 160 ms without parallel workers. With a trial index it took 0.04 ms, and the calls got faster by 43 ms (eligibility) and 60 ms (add) with +17 ms.

### 3. Controls and content wait for all JavaScript
**Severity: Medium · Blast radius: medium · Evidence: measured (lab)**

**What & where.**

- **`/committees`:** rows come from the server, but are buttons that ignore clicks until React attaches (`apps/frontend/src/app/committees/workspace/CommitteeGrid.tsx`).
- **`/recordsearch`:** `apps/frontend/src/app/recordsearch/RecordsList.tsx` leaves the form out until `apps/frontend/src/lib/useSearchModePreference.ts` has read the saved mode.
- **`/admin/audit`:** `apps/frontend/src/app/admin/audit/AuditTrailClient.tsx` requests its rows only after React attaches.
- **Invites:** `apps/frontend/src/app/auth/invite/[token]/page.tsx` loads the invite from the browser.

**Why it hurts.** Pages look ready about a second before they are. On `/committees`, clicks in that gap are lost.

**Opportunity.** Make committee rows real links, and send the invite, the first audit rows and the search form from the server; the form will still respond only once JavaScript has loaded.

**Evidence.** Throttled, 5 runs each:

| Page | First paint | Main content visible | Responds |
|---|---|---|---|
| `/committees`, Admin | 200 ms | 631 ms | 1,679 ms |
| `/committees`, Leader | 196 ms | 505 ms | 1,259 ms |
| `/committees`, Admin, phone width | 188 ms | 665 ms | 1,954 ms |
| `/recordsearch` | 188 ms | 1,193 ms | 1,193 ms |
| `/admin/audit` | 204 ms | 1,289 ms | 1,289 ms |
| Invite | 180 ms | 1,260 ms | 1,260 ms |

Field: invite LCP p50 / p75 is 2,486 / 3,560 ms (Sentry, 12 loads, a signal only). All 65 recorded rage clicks were on `/committees`, from one person; their cause is unknown.

### 4. Selecting a committee runs about 12 database steps every time
**Severity: Medium · Blast radius: small · Evidence: measured (field)**

**What & where.** A selection calls `apps/frontend/src/app/api/lib/committeeDetail.ts`. The session and term lookups, the committee with its nested members, a group of parallel reads, and then its history each wait for the one before. `apps/frontend/src/app/committees/workspace/useCommitteeDetail.ts` keeps only the current committee, so returning to one seen a moment ago loads it again. On desktop, each digit typed in the ED filter that hides the selected committee selects and requests the first match, with no pause for typing (`apps/frontend/src/app/committees/workspace/CommitteeWorkspace.tsx`).

**Why it hurts.** It slows "select a committee", one of the most used actions in the app.

**Opportunity.** Load history only when its tab opens, and reuse a committee that was just loaded.

**Evidence.**

- **Field:** the browser waits p50 396 ms, p75 481 ms, p95 1,003 ms for this request (252). The server side is p50 205 ms, p95 514 ms (704).
- **Lab:** 17 statements in about 12 steps. Seats show 309 ms after the click, or 457 ms with +17 ms. Without the delay, most of the wait is finding 1.
- **Typing a two-digit ED number** sent 2 committee requests in every run.

### 5. Some production requests take seconds, probably from cold starts
**Severity: Medium · Blast radius: large · Evidence: measured (field)**

**What & where.** All server routes. A new server instance loads its code, then `apps/frontend/src/lib/prisma.ts` starts the database engine and connects on first use. The hosted database may also have to wake up.

**Why it hurts.** With few users, people often arrive when nothing is running. The lab numbers in this review are the good case.

**Opportunity.** Reduce start-up work, and the number of separate requests a first view needs.

**Evidence.**

- **Measured:** 567 of 7,345 requests (7.7%) spent over 100 ms loading page code, p50 250 ms and p95 447 ms.
- **Measured:** fast typical times with a slow tail.

| Request | p50 | p95 | Calls |
|---|---|---|---|
| `/admin/weighted-table`, all requests | 66 ms | 2,370 ms | 70 |
| `/admin/weighted-table`, real page renders | 872 ms | 4,000 ms | 21 |
| Member name search | 148 ms | 2,152 ms | 36 |
| Home `/` | 24 ms | 1,279 ms | 859 |
| `/committees` | 105 ms | 1,053 ms | 710 |

- **Inferred:** that cold starts cause the tail. Code loading alone doesn't explain seconds; instance start, database wake-up and first connection weren't separated. The weighted-table page runs only 4 quick statements (16 ms in the lab), which points away from its own queries.

### 6. Confirming about 10 submissions at once can time out
**Severity: Medium · Blast radius: small · Evidence: measured (lab)**

**What & where.** `apps/frontend/src/app/api/admin/meetings/[meetingId]/decisions/route.ts` handles every selected submission in one transaction, one after another, with the full eligibility check for each. It sets no timeout, so Prisma's 5-second default applies. `apps/frontend/src/app/admin/meetings/PendingSubmissionsTable.tsx` offers select-all, and the request has no size limit.

**Why it hurts.** On "confirm a batch at a meeting", the Admin waits five seconds, sees "Internal server error", and nothing is saved. Trying again fails the same way. Choosing fewer works, but nothing says so.

**Opportunity.** Run the checks before the transaction, set an explicit timeout, and cap the batch.

**Evidence.** API time, 5 runs each:

| Submissions | +17 ms | +13 ms |
|---|---|---|
| 1 | 0.7 s | not measured |
| 5 | 2.9 s | not measured |
| 8 | 4.5 s | not measured |
| 9 | 4.9 s | not measured |
| 10 | fails at 5.1 s | 4.0 s |
| 15 | not measured | fails at 5.1 s |
| 20 | fails at 5.1 s | not measured |

Every failure was Prisma error P2028, and nothing was saved. With no added delay, 40 submissions took 2.8 s and passed. Production failures weren't looked for, and the usual number of pending submissions is unknown; the lab copy had one.

### 7. Opening the petition outcome committee list freezes the page
**Severity: Medium · Blast radius: small · Evidence: measured (lab)**

**What & where.** `apps/frontend/src/app/admin/petition-outcomes/PetitionOutcomesClient.tsx` puts all 659 committees in one Select, and `apps/frontend/src/app/admin/petition-outcomes/page.tsx` loads them with all their seats. The form's text fields live in the same component, so each keystroke renders the closed list again.

**Why it hurts.** On "record a petition outcome", the page freezes for half a second when the list opens, and typing lags.

**Opportunity.** Use a searchable list that renders only what is visible.

**Evidence.** Opening the list takes 152 ms unthrottled and 552 ms throttled. Each keystroke takes 32 and 104 ms; that the list causes this is inferred from the code. The page had 5 or fewer views in 30 days.

### 8. A large absentee file can crash the report server
**Severity: Medium · Blast radius: medium · Evidence: measured (lab)**

**What & where.** `apps/report-server/src/reportProcessors/absentee/AbsenteeDataLoader.ts` reads the whole file, and `apps/report-server/src/utils/csvProcessor.ts` parses it into one set of rows and copies them into a second. `apps/frontend/src/app/api/getCsvUploadUrl/route.ts` accepts files up to 50 MB. The report server may use 384 MB of JavaScript memory.

**Why it hurts.** A file the app accepts can stop the report server, which also loses every other running or waiting report.

**Opportunity.** Count rows while reading the file instead of keeping it.

**Evidence.** Made-up rows with the real 65 columns, loading step only, one run per size, 384 MB limit, Node 25 on a Mac:

| Rows | All columns filled | 3 in 5 columns filled |
|---|---|---|
| 40,000 | 37.4 MB, passed | 17.1 MB, passed |
| 45,000 | about 42 MB, ran out of memory | 19.2 MB, passed |
| 50,000 | ran out of memory | 21.3 MB, passed |
| 55,000 | not measured | about 23.5 MB, ran out of memory |

The limit follows the row count more than the file size. The size of real files is unknown. An earlier project benchmark parsed 50,000 rows (52 MB) within about 320 MB on Node 22; it seems to cover only the first of the two copies.

### 9. Changing max seats runs about 1,300 queries in one transaction
**Severity: Medium · Blast radius: small · Evidence: measured (lab)**

**What & where.** On a change in `apps/frontend/src/app/api/admin/governance-config/route.ts`, `apps/frontend/src/app/api/lib/seatReconciliation.ts` calls `recomputeSeatWeights` in `apps/frontend/src/app/api/lib/seatUtils.ts` for each committee. That is two queries for each of 659 committees, inside one transaction limited to 30 s.

**Why it hurts.** When an Admin changes the setting they wait an estimated 25 s. With slower round trips or more committees it would fail and roll back, and the setting couldn't be changed from the app.

**Opportunity.** Set all the weights in one statement.

**Evidence.** Raising the limit from 4 to 5 takes 1.0 s with no delay and 25.0 s with +17 ms. Lowering it back takes the same. All runs succeeded. By arithmetic, the 30 s limit is reached at about 22 ms per round trip, or at about 790 committees. This is a rarely used setting.

### 10. An unused crypto library ships on every page
**Severity: Low · Blast radius: large · Evidence: measured (lab)**

**What & where.** `packages/shared-validators/src/fileUtils.ts` imports Node's `crypto` for one server-side fallback, and `packages/shared-validators/src/index.ts` re-exports it. `apps/frontend/src/app/layout.tsx` reaches that file through `apps/frontend/src/contexts/VoterSearchContext.tsx`, `apps/frontend/src/lib/searchFieldUtils.ts` and `apps/frontend/src/app/recordsearch/fieldsConfig.tsx`. The package is CommonJS, so the build keeps all of it and adds a browser version of `crypto`.

**Why it hurts.** On a first visit, every page downloads and runs 326 KB (100 KB compressed) that no browser code uses.

**Opportunity.** Keep server-only helpers out of the shared package's main entry point.

**Evidence.** Time until the page responds, throttled, with and without that one file, over HTTP/2, 7 runs per side:

| Page | Today | Without it | Difference |
|---|---|---|---|
| `/`, first visit | 1,282 ms | 1,119 ms | 163 ms |
| `/committees`, first visit | 1,898 ms | 1,735 ms | 163 ms |
| `/recordsearch`, first visit | 1,415 ms | 1,245 ms | 170 ms |
| `/admin/audit`, first visit | 1,381 ms | 1,216 ms | 165 ms |
| `/`, repeat visit | 330 ms | 315 ms | 15 ms |
| `/committees`, repeat visit | 1,489 ms | 1,450 ms | 39 ms |

First paint doesn't change. These times aren't comparable with the Journeys table, which used HTTP/1.1.

### 11. Voter search scans the table twice; Load More repeats both
**Severity: Low · Blast radius: small · Evidence: measured (lab)**

**What & where.** `apps/frontend/src/app/api/fetchFilteredData/route.ts` fetches a page of voters, then counts all matches. VoterRecord has only its primary-key index, so both read every row. "Load More" in `apps/frontend/src/app/recordsearch/ResultsPager.tsx` runs both again although `apps/frontend/src/app/recordsearch/RecordsList.tsx` ignores the new count, and it gives no sign that it is working.

**Why it hurts.** It slows "search voters", and grows with the voter table.

**Opportunity.** Skip the count on Load More, run it alongside the page on a new search, and show progress; test a name index before adding one.

**Evidence.** Plans for a common last name: 23 ms for the page and 23 ms for the count, or 48 and 51 ms without parallel workers. That is a small part of the wait, which is mostly browser and network: search 353 / 458 ms and Load More 323 / 434 ms, throttled / + 17 ms. Field: p50 87 ms, p95 1,193 ms (170 calls, including single-voter lookups).

### 12. Home and report form pages give no sign that they are loading
**Severity: Low · Blast radius: medium · Evidence: measured (lab)**

**What & where.** `apps/frontend/src/app/page.tsx` waits for every query in `apps/frontend/src/components/home/loadHomeSummary.ts` before sending anything. The report form pages, six of which load through `apps/frontend/src/lib/loadScopedReportPageData.ts`, have no loading state either.

**Why it hurts.** After a click the old page stays, unchanged, until the new one is ready. A slow start (finding 5) would stretch that to seconds; this is inferred.

**Opportunity.** Add loading states, and send the page frame before the data.

**Evidence.** From `/reports`, throttled / + 17 ms: to home 142 / 243 ms (Admin) and 156 / 241 ms (Leader); to the roster report form 275 / 301 ms and 264 / 313 ms. Opening `/committees` the same way shows its loading state after 93 / 90 ms.

## Already good

- **`/committees` sends its first view from the server.** `apps/frontend/src/app/committees/workspace/loadWorkspaceSeed.ts` sends the grid, then streams the first committee. LCP is 680 ms for an Admin and 516 ms for a Leader, throttled.
- **Selection, tabs and filters don't reload the page.** They change the URL without a page request.
- **`/reports` renders its first list on the server,** and `apps/frontend/src/hooks/useReportJobsPoll.ts` skips hidden tabs and slows down when idle.
- **One session lookup per page render.** `apps/frontend/src/lib/serverSession.ts` shares it between the layout and the page.
- **Leader scope is applied in SQL,** not by loading the county and filtering it.
- **Committee badges in search results use one lookup per page:** `apps/frontend/src/app/api/lib/recordSearchCommittees.ts`.
- **Typing in the add form or the record search form** doesn't re-render the page around it.
- **Voter and weighted-table imports are batched,** and the spreadsheet library isn't in the shared browser code.

## Backlog-only notes

### B1. Report forms go quiet after "Report queued"
**What & where.** `apps/frontend/src/components/reports/ScopedReportForm.tsx` shows a 4-second message, then nothing until the file is ready.

**Why defer.** The only two timings in the field data are 4.2 s and less, too few to judge.

**Future direction.** Show progress until the file is ready.

### B2. The eligibility flag list loads up to 500 rows at once
**What & where.** `apps/frontend/src/app/admin/eligibility-flags/EligibilityFlagsTable.tsx` renders every row, and all of them again when "Review" is clicked.

**Why defer.** "Review" takes 264 ms throttled with 500 rows, on a rarely visited page.

**Future direction.** Page the list.

### B3. The report server runs two jobs at once on a small machine
**What & where.** `apps/report-server/src/index.ts` allows two jobs together, and the countywide sign-in sheet prints in one piece, unlike the sliced committee report in `apps/report-server/src/utils.ts`.

**Why defer.** A 2,917-member sheet (320 pages) used about 380 MB more browser memory than a 151-member one, in two runs each. Mac and Linux memory figures aren't comparable, and nothing shows it has failed.

**Future direction.** Measure on the server itself.

### B4. The missing-committees check groups the whole voter table
**What & where.** `apps/frontend/src/lib/committees/missingCommittees.ts`.

**Why defer.** It takes 285 ms in the lab and about 2.5 s in production (2 calls), but only one card on a setup page waits for it.

**Future direction.** Run it when asked for, not on every visit.

### B5. The report list asks file storage about each report
**What & where.** `apps/frontend/src/lib/reportsHub.ts` checks about 25 files in storage before the list is sent.

**Why defer.** It couldn't be measured: the lab has no storage, and traces don't record these calls. Field: `/api/reports` is p50 258 ms, p95 1,110 ms (117).

**Future direction.** Record the calls in traces, then decide.

### B6. `/committee-reports` jumps on a full page load
**What & where.** `apps/frontend/src/app/committee-reports/XLSXConfigForm.tsx` starts with three sections open, and `apps/frontend/src/components/ui/accordion.tsx` plays its opening animation on them.

**Why defer.** Layout shift is 0.441 on a full load (over 0.25 is poor) and 0.000 with the animation off. But it is one jump right after first paint, and arriving from `/reports` showed none.

**Future direction.** Play the animation only when someone opens a section.

## Not a finding

- **The admin sidebar loading 13 admin pages in advance.** `apps/frontend/src/app/admin/AdminSidebar.tsx` does this on purpose. Blocking it didn't make the first `/admin/audit` row faster (1,554 ms with, 1,558 ms without, 7 runs each).
- **The audit user filter reading every audit row.** It takes 2.8 ms.
- **An assembly-district index for the add form's search.** One district is about a fifth of the voters, and the scan takes 43 ms.
- **The analytics library on every page.** It is in use. Whether it could load later wasn't tested.
