---
name: simulated-user-testing
description: Run simulated user testing of voter-file-tool. A naive `ux-persona` agent does one user story in Chrome against a local copy of the DB, then answers a fixed survey and an interview, and the orchestrator scores the run. Use when running or re-running a user story (`user-stories/US-NN.md`), adding a story, or measuring clicks, scatter and completeness for a flow.
---

# Simulated user testing

You are the **orchestrator**. For each run you reset the test DB, sign a test user in, hand a naive persona agent a
brief, then survey and interview it, measure the run and write it up. The persona knows only its brief; you know the
code.

| What | Where |
| --- | --- |
| Stories (goal, success criteria, key questions) | `user-stories/US-NN.md` |
| Persona agent (tool allowlist enforced by the harness) | `.claude/agents/ux-persona.md` |
| Survey, sent verbatim | [survey.md](survey.md) |
| Run-file schema | [findings-template.md](findings-template.md) |
| Transcript metrics | [tmetrics.sh](tmetrics.sh) |
| Keep dev routes compiled during a run | [keepwarm.sh](keepwarm.sh) |
| DB, server and sign-in helpers | `apps/frontend/.claude/skills/run-frontend/` (`reset-ust-db.sh`, `serve.sh`, `session.sh`) |
| Run output, expert paths, fixtures | `.scratch/user-story-testing/runs/<date>/` (private tracker) |
| Screenshots | `.scratch/user-story-testing/data/<date>/<run-id>/` |

`<date>` names one set of runs: the day the set starts (`YYYY-MM-DD`), kept for every session of that set. When that
folder already holds another set, add a suffix (`2026-11-29-full`), so one set never overwrites another's expert
paths, fixtures or synthesis.

The local DB is real voter data and this repo is public. Voter names, addresses, user names and emails go only in
`.scratch`, never in the repo, a commit message or a PR.

Shell paths below are relative to `apps/frontend/` unless they start with `skills/` or `.scratch/` (repo root).
`BASE=http://ust.localhost:3003`.

## Rules

- **One run at a time.** Runs share one Chrome profile and one DB.
- **The persona stays naive.** Each run is a fresh agent with `subagent_type: ux-persona` and `model` set. Never a
  fork or a general-purpose agent: a fork inherits your conversation, expert paths included. Its prompt is only the
  brief. Send the survey and interview to the same agent with SendMessage. No worktree isolation.
- **You write the expert paths and pick fixtures yourself**; don't delegate them.
- **Leave other sessions' servers alone**: :3000 is the developer's own, :3002 may be another session's. This skill
  serves on :3003.

## Models

| Model | Runs | Why |
| --- | --- | --- |
| Sonnet | every story, at each of its viewports | the default; cheapest per run, and if Sonnet strays a real user will too |
| Opus | one D run per P1 story | the checker: it checks its own work (opens Pending, opens the PDFs) and finds bugs the others miss |
| Haiku | D and M, US-08 and US-11 only | low-patience stress test on read-only stories; on write stories it costs more than Opus and adds less |

Reading the tiers: every model lost means the path is broken; Sonnet lost but Opus fine means learnable but not
obvious; only Haiku lost means minor.

Order: story by story, so each story's runs share one expert path and fixture, and a broken story shows after its
first run. Inside a story: Sonnet D, Sonnet M, Opus D, Haiku D, Haiku M. Run-id: `us01-sonnet-m`
(`us<NN>-<model>-<d|m>`).

## 0. Once per session

1. **PostHog query access.** §6 needs the PostHog MCP's `execute-sql`; the app's `.env` has only the ingest key.
   The plugin is off in global settings, so start the session with
   `claude --settings '{"enabledPlugins":{"posthog@anthropic-plugin-directory":true}}'`. Without it, events still
   arrive tagged but the run files' PostHog rows stay empty.
2. **Serve a checkout that has `qa_run`:** `grep -n QA_RUN_PARAM src/lib/qaTags.ts` must hit.
3. **Base DB:** `.claude/skills/run-frontend/reset-ust-db.sh --rebuild-base` (~10 s). Builds `vft_ust_base` from
   `postgres1` (read only) and seeds the fixtures: a fake Admin `ust-admin`, no sessions, no reports. Rerun it when
   `postgres1` changes.
4. **Start the stack** in the background:
   ```bash
   .claude/skills/run-frontend/serve.sh --workspace --db vft_ust --port 3003 --host ust.localhost --with-report-server
   ```
   Check that `curl -s $BASE/api/auth/session` returns `null` and the log's first line names `vft_ust`. The host must
   be `ust.localhost` ([why](#sign-in)).
5. **Expert path, once per story, before its naive runs** (so watching them doesn't shape it): from the code and the
   UI, signed in as the story's persona, the shortest click path with clicks and typed fields counted, at D and at
   M if the story has M, plus the places that answer each key question. Save to
   `.scratch/user-story-testing/runs/<date>/expert-<story>.md`. Redo it when the UI changed since the last one.
   Starting from an earlier set's expert path, re-walk the clicks and recheck every factual claim (weights,
   eligibility, which committees can take a candidate) against the DB and the code that computes it.
6. **Fixtures**, per story that needs one (the story file says what): pick them in `vft_ust_base` and record them in
   `.scratch/user-story-testing/runs/<date>/fixtures.md`. Use the same fixture for every run of a story, so the runs
   compare. A fixture has to look right to a person who knows the county, not only pass the app's rules. For a
   candidate voter (US-01): passes every hard check for one of the Leader's EDs with an open seat (registered,
   enrolled DEM, right AD, not already a member or submitted; `src/lib/eligibility.ts`), **and** lives in the
   committee's town: the voter's `townCode` maps to the committee's `cityTown` (`src/lib/lted/monroeTownCodes.ts`;
   Rochester is 080). `city` is the postal city, and county leg district 17 also covers Irondequoit (040), so a
   Rochester-postal voter can be out of town; a persona who knows the town stops there.
7. **Phone tab**, before the first M run. M is a real 390px viewport, reached by docking DevTools in one reused tab.
   It must be the **first tab of your MCP group**: call `tabs_context_mcp` with `createIfEmpty: true` before any other
   tab exists, then navigate it to `$BASE/api/auth/session?qa_agent=1`. Closing a group's first tab removes the
   whole group and orphans the docked tab, so open every other tab after it; those close safely. Ask the user to
   press ⌘⌥I in it and dock DevTools to the right (the Chrome tools can't open DevTools). Then `resize_window 945
   1017` and check `innerWidth == 390`; adjust the width until it is. Never close this tab.
8. **First run of a session on a new setup:** do one Haiku US-08 run at D and then at M end to end, to check the
   reset, sign-in, tagging, that DevTools stays docked and `innerWidth` stays 390 through sign-in and redirects.
   Discard it if anything was wrong.

## 1. A run

1. **Reset:** `.claude/skills/run-frontend/reset-ust-db.sh` (~2–5 s). First check no other session is
   mid-run on `vft_ust`, since the reset ends every connection and deletes every session:
   `docker exec frontend-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "select pid, backend_start from pg_stat_activity where datname = \$\$vft_ust\$\$"'`.
   The script warms the server afterwards, absorbing the one failed query each cut connection causes; if the warm-up
   fails, restart the stack.
2. **Story state:** if the story needs state the base doesn't have (a pending proposal, a reported resignation),
   create it now, through the app or the API as the user who would have made it, then sign that user out
   ([Sign out](#sign-out-or-swap-users)).
3. **Keep warm:** start [keepwarm.sh](keepwarm.sh) with the Bash tool's `run_in_background`. Next dev unloads a
   route ~60 s after its last request, and an API route's recompile (~10 s) outlasts the client's 10 s mutation
   timeout, so an idle persona's next write fails with "Request timed out" or "Unexpected end of JSON input". That
   is a dev-server artifact, not a finding. Add a route the story uses to the script's lists if it isn't there.
4. **Sign in** the persona's user ([procedure](#sign-in)): the Leader is the ROCHESTER LD 17 Leader
   (`session.sh --db vft_ust --jurisdiction "ROCHESTER 17" Leader`), the Admin is `session.sh --db vft_ust --user
   ust-admin Admin`. For D, sign in in a **new tab** (`tabs_create_mcp` on `$BASE/api/auth/session?qa_agent=1`) and
   keep it: it becomes the persona's tab. For M, sign in in the phone tab. The brief names the tab either way: a
   persona told to open its own tab can reuse the phone tab and run "desktop" at phone width.
5. **Window:** D: `resize_window 1280 800`, check `innerWidth == 1280`. M: `resize_window 945 1017`, check
   `innerWidth == 390` and that DevTools is still docked. Measure in the tab that's in front: a background tab
   reports a stale size. A newly created D tab is in front; for M, close the D tab first so the phone tab is. The
   window width that gives 390 depends on the docked DevTools width; when the user resizes DevTools, find the new
   width again.
6. **Spawn** the persona with the [brief](#2-brief) and note the start time. Wait for its notification.
7. **Survey:** SendMessage [survey.md](survey.md)'s text block, verbatim.
8. **Interview:** read the step log and SendMessage 4–6 questions ([§4](#4-interview)).
9. **Score and write** the run file from [findings-template.md](findings-template.md): metrics ([§5](#5-metrics)),
   the scatter against the story's key questions, the Goal word against the story's success criteria, and the DB
   check for write stories (each story file gives its check). Replace voter names, then commit it:
   `git -C .scratch add user-story-testing/runs/<date>/<file> && git -C .scratch commit -m "user-story-testing: <run-id>"`
   (from the repo root).
10. **Cleanup:** stop keepwarm (TaskStop), `session.sh --db vft_ust --cleanup`, load `$BASE/api/auth/session` once
   so Auth.js clears the cookie, close the D tab and any tab the persona opened (never the phone tab), `resize_window 1280 800`.

Write stories: the roster and weight-summary pages pick the format with a native `<select>`, which Chrome draws
outside the page, so screenshots don't show the options and clicks can't pick one; `form_input` sets it. A persona
stuck there is a tools limit, not a finding. A file button (the resignation letter, US-10) opens the OS file picker,
which the persona can't use and which can stay open over Chrome: after a run whose transcript clicks one, ask the
user to cancel any open picker before the next run.

### Sign in

**Why `ust.localhost`.** The Chrome profile holds the developer's own httpOnly `authjs.session-token` for
`localhost` (cookies ignore the port), and a script can't overwrite an httpOnly cookie, so on `localhost` the
persona would silently be the developer. On `127.0.0.1`, Next.js rewrites request URLs to `localhost`, so Auth.js
redirects sign-in and sign-out there. `*.localhost` resolves to loopback in Chrome and curl, shares no host-only
cookies with `localhost`, and Next leaves it alone. `serve.sh --host` binds 127.0.0.1, so curl can also use
`http://127.0.0.1:3003`.

1. Make a token: `session.sh --db vft_ust --jurisdiction "ROCHESTER 17" Leader` or
   `session.sh --db vft_ust --user ust-admin Admin`. `session.sh --db vft_ust --list` shows the users.
2. In a tab on `$BASE/api/auth/session` (a new tab's first URL gets `?qa_agent=1`), run this with `javascript_tool`,
   `TOK` and `want` filled in. Go on only on `ok: true`.
   ```js
   const TOK = "run-frontend-leader-…";
   const want = { privilegeLevel: "Leader", jurisdictions: ["ROCHESTER LD 17"] }; // Admin: []
   const session = () => fetch("/api/auth/session", { cache: "no-store" }).then(r => r.json());
   let out;
   if (await session() !== null) {
     out = { ok: false, why: "already signed in here: sign out first" };
   } else {
     document.cookie = `authjs.session-token=${TOK}; path=/; SameSite=Lax`;
     const s = await session();
     const r = s ? await fetch("/api/user/jurisdictions") : null; // Leader and above
     const j = r && r.ok ? await r.json() : [];
     const got = { privilegeLevel: s?.privilegeLevel ?? null,
       jurisdictions: j.map(x => `${x.cityTown} LD ${x.legDistrict ?? "*"}`).sort() };
     out = { ok: got.privilegeLevel === want.privilegeLevel &&
       JSON.stringify(got.jurisdictions) === JSON.stringify(want.jurisdictions), host: location.host, got };
   }
   out
   ```
   Jurisdictions are the active term's. The session response also holds the user's name and email: keep them out
   of run files.
3. The cookie covers the whole host, so the persona's tab opens signed in.

#### Sign out, or swap users

Once Auth.js re-issues the cookie as httpOnly, a script can't replace it (step 2's guard catches that).
`session.sh --db vft_ust --cleanup` (or a reset) deletes every `run-frontend-*` Session row; then load
`$BASE/api/auth/session` once and Auth.js clears the cookie. `fetch("/api/auth/session")` then returns `null`.

#### Invitee (US-13)

Issuing an invite sends no email: `POST /api/admin/invites` as Admin returns `inviteUrl` on `$BASE`, and refuses an
email that already has a User. Google sign-in can't be automated, so issue the invite, insert a ReadAccess `User`
with that email, sign it in as above, and give the persona the invite URL; the invite page applies a matching invite
for a signed-in user. The skipped Google click is a known gap; note it in the run file.

## 2. Brief

No UI words ("Submission", "Exit Report", "workspace", "Reports page"); domain words (ED, seat, petition,
resignation) are fine. The brief never says what "done" is: that's the story's success criteria, which you score
against.

```text
You are {persona}. {persona background}

What you want to do: {the story's goal}
{the story's facts the person would know, from its fixture}

Screen: {D: a laptop browser window, 1280×800 | M: a phone}. Use the existing tab {tab-id}, don't open a new tab
and don't resize the window; navigate that tab to the start URL.
Start here, exactly: http://ust.localhost:3003/?qa_agent=1&qa_run={run-id}
You're already signed in.
Use the app's own links and buttons to get around; don't type URLs.

When you're done or give up, write your report.
```

Persona backgrounds:
- **Leader:** "a newly appointed Democratic committee Leader for part of Rochester's Legislative District 17. You
  know how the party's committee system works (election districts, seats, petitions, resignations), but you've
  never used this website before."
- **Admin:** "on the county Democratic party's staff. You know the party's rules and the county well, but you've
  never used this website's screens before."
- **Invitee:** "someone who was emailed an invite link to this website. You know nothing else about it." The
  Invitee's brief starts at the invite URL with `?qa_agent=1&qa_run={run-id}` appended, and says "You're signed in
  with your Google account" instead of "You're already signed in".

### `qa_run`

`?qa_run=<id>` on the persona's first URL tags every PostHog event from that tab with `properties.qa_run`, so one
run's events can be queried exactly (`src/lib/qaTags.ts`). It implies `qa_agent`. The id must match
`[A-Za-z0-9_-]{1,64}`; an invalid id is dropped with a console warning and the tab is tagged as agent traffic with
no run. The tag lives in the tab's sessionStorage: it sticks through navigations, reloads and sign-out, and is read
on each full page load. A later URL with a new `qa_run` retags the tab.

## 3. Survey

[survey.md](survey.md), verbatim, every run.

## 4. Interview

Always ask, when they apply:
- "Where on screen did you see that?" for **every** bug or wrong behaviour the persona claims. Personas retract or
  correct claims when asked; an unchecked claim isn't a finding.
- "Where did you expect {key question} to be answered?", once for each of the story's key questions the persona
  didn't answer. The answers go in the scatter table.
- M only: "Was anything hard to see or tap at this size?"

Fill the rest, 4–6 questions in all, aimed at logged steps:
- "At step {n} you {action}. What did you expect to find there?"
- "At step {n} you hesitated. What were you choosing between?"
- "What word or label on the screen meant something different to you than to the app?"
- "How did you decide it was done? What would have convinced you sooner?"

Use only the persona's and the app's words. Never expand an abbreviation or explain a term the persona didn't: it
puts your guess in the persona's mouth.

## 5. Metrics

**From the transcript (the numbers of record):** `skills/simulated-user-testing/tmetrics.sh <output-file>` on the
persona's output file lists every Chrome action in order and sums `message.usage`, each message once.
- **Clicks:** `computer` clicks, minus clicks that only focus a field before typing.
- **Typed fields:** fields typed into or set (`type`, `form_input`), once per field.
- **Model calls and tokens:** the usage summary for the whole agent (run + survey + interview). The task
  notification's `subagent_tokens` is not the total.
- **Duration:** first and last timestamps.
- **Compliance:** any tool call outside the agent's allowlist (should be none). A call the harness rejected as an
  unknown tool is an attempt: record its name, it isn't a breach.

**PostHog (cross-check, and the only source for routes, surfaces, rage clicks and exceptions).** Local events go to
the production project. Query raw `execute-sql`, not `query-trends`: the typed runners apply the test-account filter,
which drops `qa_agent` events. Query after the interview (ingestion lag is usually under a minute).

```sql
SELECT
  countIf(event = '$autocapture' AND properties.$event_type = 'click')  AS clicks,
  countIf(event = '$autocapture' AND properties.$event_type = 'change') AS typed_fields,
  countIf(event = '$pageview')                                          AS route_changes,
  uniqExactIf(replaceRegexpAll(properties.$pathname, '/[0-9a-z]{20,}|/[0-9]+', '/:id'), event = '$pageview')
                                                                         AS distinct_surfaces,
  countIf(event = '$rageclick')                                         AS rageclicks,
  countIf(event = '$exception')                                         AS exceptions
FROM events
WHERE properties.qa_run = '{run-id}' AND timestamp > now() - INTERVAL 1 DAY
```

Known differences from the transcript: PostHog counts focus clicks, misses taps before hydration or on
non-interactive spots, and counts a date input once per segment. Note any other difference in the run file.

**Judged by you:** wrong turns, gave up (y/n), scatter per key question, clarity 1–5 with a reason, naive − expert
clicks, completeness (`Implemented`, `Partially Implemented`, `Implemented with Bugs/Risks`, `Not Implemented`), and
on M: blocked, painful or fine.

## 6. After a set of runs

Write `.scratch/user-story-testing/runs/<date>/synthesis.md`: completeness per story against
`docs/SRS/SRS_USER_STORY_VALIDATION_MATRIX_2026-02-23.md`; a usability table per story (expert clicks, naive
clicks, gap, clarity, survey); scatter per key question; a surface × entity matrix (where each entity appears, where
it should link but doesn't, actions that exist in one place only); ranked tie-in proposals; mobile. File tickets
`needs-triage`, grouped by theme.

Final cleanup: stop the :3003 server and the report server (by the PIDs `lsof -tiTCP:3003 -sTCP:LISTEN` and
`lsof -tiTCP:8081 -sTCP:LISTEN` print), `session.sh --db vft_ust --cleanup`, close the tabs left in your MCP group.
Leave `vft_ust` and `vft_ust_base`.

## Adding a story

Add `user-stories/US-NN.md` with the frontmatter `id, persona, viewports, priority, srs_ref, status` and sections
Goal (the persona's words, no UI terms), Fixture (if any), Success criteria (observable, with the DB check for a
write), and Key questions. A story that produces a file is done when each file is opened: personas never press print
(the browser dialog would stop the run), so a file generated but not opened is `generated`, not `opened`.

## What a run costs

About 10 minutes of orchestrator time per run (reset, sign-in, survey, interview, run file, cleanup), plus about
15 minutes per story for the expert path and fixture. The persona itself takes 1–3 minutes. Per run, whole agent:
Sonnet 10–25 model calls and 120–560k input tokens (cache reads mostly), 3–8k output; Opus about 1.5× Sonnet;
Haiku about Opus on write stories. Read-only stories sit at the low end, write stories at the high end. Each run
adds about 10–15k tokens to your context, so plan about one orchestrator session per story's set of runs.
