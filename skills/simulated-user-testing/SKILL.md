---
name: simulated-user-testing
description: Run simulated user testing of voter-file-tool. A naive `ux-persona` agent does one user story in Chrome against a local copy of the DB, then answers a fixed survey and an interview, and the orchestrator scores the run. Use when running or re-running a user story (`user-stories/US-NN.md`), adding a story, or measuring clicks, scatter and completeness for a flow.
---

# Simulated user testing

You are the **orchestrator**. For each run you start the run with a script, sign a test user in, hand a naive persona
agent a brief, survey and interview it, then finish the run with a script and write it up. The persona knows only its
brief; you know the code. The usual job is a **re-run** of 2–3 stories after a fix: their prep is frozen, so a run
is about six calls of yours plus the persona's.

| What | Where |
| --- | --- |
| Stories (goal, success criteria, key questions) | `user-stories/US-NN.md` |
| Frozen per-story prep: expert path, Goal rule, brief, state, DB check | `.scratch/user-story-testing/prep/US-NN/` ([format](prep-template.md)) |
| Persona agent (tool allowlist enforced by the harness) | `.claude/agents/ux-persona.md` |
| Session check | [preflight.sh](preflight.sh) |
| Start and finish a run | [run-start.sh](run-start.sh), [run-finish.sh](run-finish.sh) (`--help`) |
| Metrics, clarity, generated tables | [ust_runs.py](ust_runs.py) |
| Survey, sent verbatim | [survey.md](survey.md) |
| Run file: front matter and body | [findings-template.md](findings-template.md) |
| Stack, DB reset, sign-in tokens | `apps/frontend/.claude/skills/run-frontend/` (`serve.sh`, `reset-ust-db.sh`, `session.sh`) |
| Run files and tables | `.scratch/user-story-testing/runs/<set>/` |
| Screenshots, report files (voter data) | `.scratch/user-story-testing/data/<set>/<run-id>/` |

`<set>` names one batch of runs: the day it starts (`YYYY-MM-DD`), kept for every session of that batch, with a suffix
when the folder already holds another batch (`2026-11-29-full`).

The local DB is real voter data and this repo is public. Voter names, addresses, user names and emails go only in
`.scratch`, never in the repo, a commit message or a PR. Paths below are from the repo root.
`BASE=http://ust.localhost:3003`.

## Rules

- **One run at a time** on this machine: runs share one Chrome profile and one DB. `run-start.sh` takes a lock and
  `run-finish.sh` releases it.
- **The persona stays naive.** Each run is a fresh agent with `subagent_type: ux-persona` and `model` set, never a
  fork or a general-purpose agent (a fork inherits your conversation, expert paths included). Its prompt is only the
  brief. Survey and interview go to the same agent by SendMessage. No worktree isolation.
- **Run personas from a fresh session whose user messages name only run-ids.** The harness copies the user's messages to
  you into every agent you start, so "re-run US-10, the upload is fixed" briefs the persona too. If this session's user
  messages say what changed, what to look for or where things are, stop and ask for a fresh session.
- **You walk the expert paths and pick fixtures yourself.**
- **Leave other sessions' servers alone**: :3000 is the developer's own, :3002 may be another session's. This skill
  serves on :3003, :8081 and :9100.

## Models

| Model | Runs |
| --- | --- |
| Sonnet | D and M, every story, every viewport the story lists: the default naive user, and it found nearly every ticket |
| Opus | one D run, only if Sonnet strayed (wrong turns, gave up, partly) or the story ends in checking its own work (opening a report, checking Pending) |
| Haiku | off. It found nothing unique in the 2026-11-29 set and was the least rule-faithful |

Keep the M run even on Admin stories when the story lists M: the Admin tables' overflow showed only on M. Reading
the tiers: every model lost means the path is broken; Sonnet lost but Opus fine means learnable but not obvious.

**Before/after claims need repeats.** One run per cell is enough to find problems, not to show a change: with no UI
change between two sets, 12 of 40 same-model survey scores moved, by up to 2 points. To claim a fix helped, do three
Sonnet D runs (tags `-r2`, `-r3`) and compare Goal, wrong turns and clicks before survey scores. When the exact model
(`model_id`) differs from the baseline's, add a control: one run of a story whose UI didn't change.

Run-id: `us<NN>-<model>-<d|m>[-<tag>]`, e.g. `us01-sonnet-m`, `us04-sonnet-d-assisted`.

**Order:** every D run of the batch first, then every M run, so the user docks DevTools once (§0.5).

## 0. Once per session

1. **Start the session with `claude-with ph ch`** from the repo root: the persona needs Chrome for every run (`/chrome`
   turns it on mid-session) and §5 needs the PostHog MCP's `execute-sql`. Both are off by default.
   Without PostHog, events still arrive tagged, but the run files' PostHog numbers can't be filled in: write
   `posthog: n/a`.
2. **Stack**, if it isn't up, in the background:
   ```bash
   apps/frontend/.claude/skills/run-frontend/serve.sh --prod --db vft_ust --port 3003 --host ust.localhost --with-report-server --local-storage
   ```
   `--local-storage` (needs `brew install rclone`) keeps the runs' reports and letters in a folder on this machine, not in
   the shared R2 dev bucket. Reports and letters that came with the copied DB don't open under it.
   A production build: it rebuilds (~1–4 min) only when the checkout or its `NEXT_PUBLIC_*` env changed since the last
   build. A rebuild also rebuilds `packages/`, so a `next dev` in the same checkout can fail to compile meanwhile. Serve the checkout under test. If `vft_ust_base` is missing or `postgres1`
   or the checkout's migrations changed, first run
   `apps/frontend/.claude/skills/run-frontend/reset-ust-db.sh --rebuild-base` (~15 s). It applies the checkout's
   migrations to the copy and never writes `postgres1`.
3. **Preflight:** `skills/simulated-user-testing/preflight.sh <every run-id in the batch>`. It stops at the first
   problem (PostHog plugin, persona agent, :3003 healthy and built from the checkout, memory, report server, local storage, each
   story's frozen prep) and prints the session's prerequisites. Then load the PostHog `execute-sql` tool with
   ToolSearch to confirm it.
4. **Prep** for any story whose `prep/US-NN/` is missing or whose UI changed since its walk:
   [prep-template.md](prep-template.md). Do it before that story's first naive run, so watching runs doesn't shape it.
5. **The persona tab** is the first tab of your MCP group, used for every run of the session: call `tabs_context_mcp`
   with `createIfEmpty: true` before any other tab exists and navigate it to `$BASE/api/auth/session?qa_agent=1`.
   Closing a group's first tab removes the group, so open any other tab after it, and close only those. D runs:
   `resize_window 1280 800`, then check `innerWidth`. If the first tab keeps another width, open a second tab, go to
   the same URL, resize again and use that one as the persona tab, leaving the first open. Before the first M run, ask
   the user to press ⌘⌥I in the persona tab, dock DevTools to the right (the Chrome tools can't open DevTools) and
   turn its device mode off (⌘⇧M): with it on, sign-in still says ok but every click hangs for 30 s. Check that
   `navigator.maxTouchPoints` is 0, then `resize_window 945 1017` and adjust the width until the sign-in check reports
   `innerWidth` 390. A background tab reports a stale size, so check in the tab in front.

## 1. A run

1. **Start:** `skills/simulated-user-testing/run-start.sh --set <set> <run-id>`. It takes the lock, resets
   `vft_ust` (ending every connection and session), applies `prep/US-NN/state.sh`, mints the persona's token and
   prints the sign-in JS, the start URL and the filled brief.
2. **Sign in:** run the printed JS with `javascript_tool` in the persona tab (any page on `$BASE`). Go on only on
   `ok: true`. It checks the host and `innerWidth` before signing in (if either is wrong, fix it and run the same JS
   again), clears the last run's cookie and browser storage, then checks the user and the jurisdictions.
3. **Spawn** the persona with the printed brief, `{tab_id}` filled in. Wait for its notification.
4. **Survey:** SendMessage [survey.md](survey.md)'s text block, verbatim.
5. **Interview:** read the step log and SendMessage 4–6 questions ([§4](#4-interview)).
6. **Finish:** `skills/simulated-user-testing/run-finish.sh <run-id> <the notification's output file>`. It prints the
   metrics and flags, fetches report files made during the run, runs `prep/US-NN/check.sh`, prints the PostHog
   query, writes the run file with the measured front matter, cleans sessions and releases the lock.
7. **PostHog:** run the printed query with `execute-sql` (raw SQL: the typed query runners apply the test-account
   filter, which drops these events). Events arrive out of order over several minutes, so do this after the write-up
   and repeat it until `all_events` stops rising. Raise `try_no` each time: PostHog answers a repeated query from its
   cache, so unchanged text returns the old numbers.
8. **Write up** the run file ([findings-template.md](findings-template.md)): the judged fields (goal by the story's
   frozen Goal rule, survey, wrong turns, workaround, env stalls, PostHog, tickets) and the body. Replace voter names.
   `python3 skills/simulated-user-testing/ust_runs.py check <file>` lists what's missing.

After each story's runs, regenerate the tables and commit (from the repo root):
`python3 skills/simulated-user-testing/ust_runs.py tables .scratch/user-story-testing/runs/<set> && git -C .scratch add user-story-testing/runs/<set> && git -C .scratch commit -m "user-story-testing: <story>"`.

**Assisted run.** When a story's only run gives up on finding the screen, add one run tagged `-assisted` whose brief
starts at the right screen, so the next layer (the form itself) gets measured too.

### Tool limits

A tools limit is `blocked-by-tools`, never `partly` or a finding. Which criteria each story can reach is in its
`expert.md`.
- **Native `<select>`:** Chrome draws the options outside the page, so screenshots don't show them; `form_input`
  sets the value. Allowed.
- **Files to attach:** the persona has `file_upload`, and the brief gives an absolute path to a fixture in
  `prep/US-NN/`. The persona must not click "Choose file" (a native picker opens and can stay over Chrome): if a
  transcript shows that click, ask the user to cancel any open picker before the next run. The browser uploads letters
  straight to the local storage on :9100, which accepts them only from `http://ust.localhost:3003`.
- **Report files:** personas never press print. `run-finish.sh` fetches each report generated during the run and
  `check.sh` checks it, so a report story's run is scored on the right report with the right filters.

### Sign in: why `ust.localhost`

The Chrome profile holds the developer's own httpOnly `authjs.session-token` for `localhost` (cookies ignore the
port), and a script can't overwrite an httpOnly cookie, so on `localhost` the persona would silently be the
developer. On `127.0.0.1`, Next rewrites request URLs to `localhost`, so Auth.js redirects land there.
`*.localhost` resolves to loopback in Chrome and curl, shares no host-only cookies with `localhost`, and Next leaves
it alone. The session response holds the user's name and email: keep them out of run files.

**Invitee (US-13).** Issuing an invite sends no email, and Google sign-in can't be automated: `prep/US-13/state.sh`
issues the invite and inserts a ReadAccess `User` with that email, and `run-start.sh` signs it in and starts the
persona at the invite URL. The skipped Google click is a known gap; note it in the run file.

## 2. Brief

No UI words ("Submission", "Exit Report", "workspace", "Reports page"); domain words (ED, seat, petition,
resignation) are fine. The brief never says what "done" is: that's the story's success criteria.

```text
You are {persona}. {persona background}

What you want to do: {the story's goal}
{the story's facts the person would know, from its fixture}

Screen: {screen}. Use the existing tab {tab_id}, don't open a new tab and don't resize the window; navigate that tab
to the start URL.
Start here, exactly: {start_url}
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
- **Invitee:** "someone who was emailed an invite link to this website. You know nothing else about it." Says
  "You're signed in with your Google account" instead of "You're already signed in".

A file to attach goes in the facts: "The letter is the file /abs/path/to/prep/US-10/resignation-letter.pdf."

`qa_run=<run-id>` on the start URL tags every PostHog event from that tab with `properties.qa_run`
(`apps/frontend/src/lib/qaTags.ts`). It lives in the tab's sessionStorage and survives navigation, reloads and
sign-out; the next run's start URL retags the tab.

## 3. Survey

[survey.md](survey.md), verbatim, every run.

## 4. Interview

Always ask, when they apply:
- "Where on screen did you see that?" for **every** bug or wrong behaviour the persona claims. Personas retract or
  correct claims when asked; an unchecked claim isn't a finding.
- "Where did you expect to find out {key question, in the persona's words}?", once for each key question the persona
  didn't answer. The answers go in the scatter table.
- M only: "Was anything hard to see or tap at this size?"

Fill the rest, 4–6 questions in all, each anchored to a logged step:
- "At step {n} you {action}. What did you expect to find there?"
- "At step {n} you hesitated. What were you choosing between?"
- "What word or label on the screen meant something different to you than you expected?"
- "How did you decide it was done? What would have convinced you sooner?"

Every question uses only words the persona used, or words on a screen it reported, and asks about what it did or
expected. Shapes that plant an answer, with the fix:

| Planting shape | Example | Ask instead |
| --- | --- | --- |
| An app term the persona didn't use | "Where did you expect to find your weight?" | the persona's own word, or skip |
| A presupposed feature | "Where did you expect to see her listed?" | "At step 6 you opened the list. What were you looking for?" |
| A quiz | "What would you say X is?" | "At step N you read X. What did you take it to mean?" |
| Quoting help text back | "The page says '…'. What does that let you do?" | "At step N you stopped on that page. What were you deciding?" |
| A suggested answer | "Why didn't you open the roster?" | "After step N, what did you expect to do next?" |

Never expand an abbreviation or explain a term the persona didn't: it puts your guess in its mouth.

## 5. Metrics

**From the transcript (the numbers of record):** `run-finish.sh` via `ust_runs.py metrics`, which also runs alone on
any persona output file. `clicks` excludes clicks that only focus a field right before `type`; a click followed by a
screenshot and then `type` counts, since it usually opened a form with a field already focused. Fields reached with
Tab aren't counted in `typed_fields`. Usage is split at the first SendMessage into run and survey+interview; flags are text reads with no fresh screenshot (a breach of the agent's
"go by the screen" rule) and coordinates clicked 3+ times. A tool call outside the allowlist is a compliance breach;
one the harness rejected as unknown is an attempt (record the name).

**Clarity is computed** from the front matter (`ust_runs.py`):

| Clarity | When |
| --- | --- |
| 5 | at or under expert clicks, no wrong turn |
| 4 | ≤ 1 wrong turn and ≤ 1.5× expert clicks |
| 3 | 2+ wrong turns, or > 1.5× expert clicks, or only `partly` done |
| 2 | needed a workaround |
| 1 | gave up |

`blocked-by-tools` isn't scored. Override only with a written reason (`clarity_override`). Lean on naive − expert
clicks, wrong turns and scatter: they separate runs; survey items 4 and 6 barely do.

**PostHog** is the cross-check, and the only source for routes, surfaces, rage clicks and exceptions. Its systematic
differences from the transcript, so a run file mentions only others:
- desktop: +0–3 clicks (Enter submits and focus clicks are autocaptured)
- phone: −2–3 clicks (taps before hydration or on non-interactive spots aren't)
- `form_input` changes are invisible; a date input counts once per segment

**Env stalls** (timeouts, dead clicks, slow pages caused by the stack) go in `env_stalls`. Treat timing findings in a
run with stalls as suspect.

## 6. After a set of runs

`ust_runs.py tables` writes `runs/<set>/tables.md`: every run, per story, per model, tickets. Never edit it by hand
or with a regex; fix a run file and regenerate. Write `runs/<set>/synthesis.md` around it: completeness per story
against `docs/SRS/SRS_USER_STORY_VALIDATION_MATRIX_2026-02-23.md`, scatter per key question, a surface × entity
matrix (where each entity appears, where it should link but doesn't, actions that exist in one place only), ranked
tie-in proposals, mobile. End it with the findings grouped by theme, and ask the user which to file. Create tickets
only for those, plus any security or data-loss finding, which is filed without asking (`docs/agents/issue-tracker.md`,
"Filing what an agent finds").

**Handoff** to another session: `runs/<set>/handoff-<set>-<n>.md` (unique across sets), opening with the
prerequisites (`claude-with ph ch`; DevTools docked: yes/no; stack command), then what's done and what's next.

**Final cleanup:** stop the stack by the PIDs `lsof -tiTCP:<port> -sTCP:LISTEN` prints for 3003, 8081 and 9100, close the tabs left in your MCP group. Leave `vft_ust`, `vft_ust_base` and the build.

## Known caveats

- **Personas get project context.** Every persona receives the project `CLAUDE.md`, the auto-memory index and the git
  status, which name the skill, `ux-persona` and the "ROCHESTER LD 17 Leader". A grep of the 41 persona transcripts
  of the 2026-11-29 set found no use of any of it beyond what the brief and screen gave. Recheck if that context
  grows more specific.
- **Personas get the user's messages to you.** `run-finish.sh` prints the ones each persona could read and counts them in
  `forwarded_messages`. If one gives away the task, the UI or a fix, discard the run.

## Adding a story

Add `user-stories/US-NN.md` with the frontmatter `id, persona, viewports, priority, srs_ref, status` and sections
Goal (the persona's words, no UI terms), Fixture (if any), Success criteria (observable, with the DB check for a
write), and Key questions. Then its prep ([prep-template.md](prep-template.md)). A story that produces a file is done
when each file is opened: personas never press print, so a file generated but not opened is `generated`, not `opened`.

## What a run costs

Persona per run, whole agent (2026-11-29 means): Sonnet 86 s, 16 calls, ~345k cache-read; Opus 124 s, 19 calls,
~556k. Prep is ~10–20 minutes per story the first time, then reused. Each run adds about 10–15k tokens to your
context; a session holds 2–3 stories' runs.
