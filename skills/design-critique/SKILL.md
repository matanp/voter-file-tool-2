---
name: design-critique
description: Run a design critique of voter-file-tool: parallel `ux-critic` agents, one lens each, critique a user story's flow in the running app (live) or a planned UI ticket such as a ui-makeover ticket (planned), from captured screenshots, ARIA snapshots and axe reports; the orchestrator verifies, merges and files the findings. Use when critiquing a flow, screen or planned design, or adding a capture flow.
---

# Design critique

You are the **orchestrator**. You capture the evidence, brief one critic per lens, check every finding against the
evidence, merge them and act on them. Critics see only the evidence and their lens.

Neighbours: simulated user testing (`skills/simulated-user-testing/`) shows *where* naive users go wrong; critique
says *why* and what to change, and works on designs before they're built. The `whole-app-*-review` skills read the
code across the whole app; critique looks at screens, one flow or ticket at a time.

| What | Where |
| --- | --- |
| Critic agent (Read and Glob only, Sonnet) | `.claude/agents/ux-critic.md` |
| Lens texts, pasted verbatim | [lenses.md](lenses.md) |
| Critique-file schema | [findings-template.md](findings-template.md) |
| Capture flows, one per story; a generic scrolled page; helpers | [flows/](flows/) `US-NN.mjs`, `scrolled.mjs`, `lib.mjs` |
| Screenshot driver, stack, sign-in | `apps/frontend/.claude/skills/run-frontend/` (`driver.mjs`, `serve.sh`, `session.sh`, `reset-ust-db.sh`) |
| Stories and expert paths | `user-stories/US-NN.md`; `.scratch/user-story-testing/prep/US-NN/expert.md` |
| Planned designs | `.scratch/ui-makeover/` (`spec.md`, `issues/`, prototype shots in `data/proto/shots/`) |
| Output | `.scratch/design-critique/runs/<date>/<target>.md` |
| Evidence | `.scratch/design-critique/data/<date>/<target>/` (ignored by the `.scratch` repo) |

`<date>` is the day the critique starts (`YYYY-MM-DD`); `<target>` is `US-NN` or `<effort>-NN`
(`ui-makeover-10`).

Any checkout works, a worktree included. In a worktree `.scratch` is a symlink out of it, so give critics absolute
paths under the real directory (`realpath .scratch`). Live evidence is real voter data and this repo is public:
shots stay in `.scratch/.../data/`, and voter names, addresses, user names and emails go nowhere else.

## Modes

- **Live:** the target is a user story. The evidence is its flow, captured from the running app at 390 and 1280. To
  critique a feature branch before it merges, serve that branch's checkout (after `pnpm install` and
  `pnpm run build:packages` in it).
- **Planned:** the target is a ticket that proposes a UI (a ui-makeover page ticket). The evidence is the ticket,
  live "before" shots of the pages it changes, and its prototype shots if it has them. The prototype (commit
  `158e40bd`, older than `main`, shot at 375 on an anonymized DB) is rough: critics treat it as intent. Use its
  `after/` shots only: the live capture is the "before".

  | Ticket | Prototype shots (`data/proto/shots/after/{leader,dev}/`) |
  | --- | --- |
  | 01–04 | every page; `header-closed-375`, `header-menu-open-375` |
  | 07 | `reports-*` |
  | 08 | `report-drawer-*`; `reports-new-signInSheet-*` is the full-page form it replaces |
  | 09 | `recordsearch-*`, `rs-results-*`, `rs-detail-375` |
  | 10 | `home-*` |
  | 11 | `committees-requests-*` (dev) |
  | others | none: the ticket's text and sketches are the design |

## 1. Capture

1. **Stack:** :3003 against `vft_ust`, the port and DB that simulated user testing uses. Take UST's run lock for
   the whole capture, so no persona run starts meanwhile (its reset would end your session, and your cleanup would
   sign its persona out). The lock line names your target and session, so you can recognise it in a later shell. If
   taking it fails ("file exists"), read the lock: exactly your line means an earlier try of yours, so re-run only the
   reset line; anything else (a UST run, another critique) holds them: stop and wait, and never reset. Leave :3000 and
   :3002 alone. From the repo root:
   ```bash
   LOCK=$(realpath .scratch)/user-story-testing/data/.ust-run.lock
   MINE="design-critique <target> session ${CLAUDE_CODE_SESSION_ID:0:8}"
   (set -o noclobber; echo "$MINE" >"$LOCK") &&
     UST_RUN_LOCKED=1 apps/frontend/.claude/skills/run-frontend/reset-ust-db.sh   # --rebuild-base if migrations changed
   ```
   Then serve, in the background. If :3003 is already taken (`lsof -tiTCP:3003 -sTCP:LISTEN` prints a PID), reuse it
   only when it serves this checkout's current `--prod` build on `vft_ust`: its directory is this checkout's
   `apps/frontend`, the build it answers for is current (UST's `served_build`, which asks the server itself: a dev
   server or an old stamp on disk doesn't pass), and its log says `db=vft_ust`:
   ```bash
   source skills/simulated-user-testing/lib.sh; FE=$(cd apps/frontend && pwd -P)
   pid=$(lsof -tiTCP:3003 -sTCP:LISTEN | head -1); cwd=$(lsof -a -p "$pid" -d cwd -Fn | sed -n 's/^n//p')
   [[ $cwd == "$FE" && $(served_build "$cwd") == $("$FE/.claude/skills/run-frontend/build-stamp.sh") ]] &&
     head -1 "${TMPDIR:-/tmp}/run-frontend-3003.log" | grep -q 'db=vft_ust ' && echo reuse
   ```
   Otherwise it is someone else's server (UST usually serves the main checkout there): ask before stopping it.
   ```bash
   apps/frontend/.claude/skills/run-frontend/serve.sh --prod --db vft_ust --port 3003 --host ust.localhost
   ```
   `--prod` serves a production build (rebuilt, ~1–4 min, only when the checkout changed), which is what users see:
   no dev compile pauses in the timings. A worktree has no `apps/frontend/.env`, and the app won't start without
   `AUTH_SECRET`: link the main checkout's, which `serve.sh` overrides for the DB and auth URLs:
   `ln -s "$(git worktree list --porcelain | sed -n '1s/^worktree //p')/apps/frontend/.env" apps/frontend/.env`.
2. **Flow:** `flows/US-NN.mjs` walks the story's expert path and calls `snapScrolled` (`flows/lib.mjs`) at every
   screen where the user reads or decides something, so content below the fold, including inside the committees
   workspace's own scrolling panel, is captured as parts `-b`, `-c`, .... Write the flow from the expert path if it
   doesn't exist, and update it when the UI changed. A flow that takes its own first shot exports
   `firstShot = false`. Wrap each action in `timed()` (`lib.mjs`) so the log says how long the user waited.
   Planned: a flow that reaches each state the ticket redesigns, or `flows/scrolled.mjs` when loading the page
   is that state (it shoots each path scrolled through, named `$SHOT_PREFIX<slug>`, e.g. `SHOT_PREFIX=before-`).
3. **Shoot**, from `apps/frontend/`, signed in as the story's persona: the Leader is
   `TOK=$(.claude/skills/run-frontend/session.sh --db vft_ust --jurisdiction "ROCHESTER 17" Leader)`, the Admin
   `--user local-admin Admin`. For a ticket, shoot every role whose page differs, each into its own prefix
   (`before-leader-`, `before-admin-`): the Leader for member pages, the Admin for Admin views and `/admin` pages,
   and signed out (pass any string as `--token`) when the ticket redesigns the signed-out page.
   ```bash
   OUT=$(realpath ../../.scratch)/design-critique/data/<date>/<target>
   node .claude/skills/run-frontend/driver.mjs --token "$TOK" --base http://ust.localhost:3003 \
     --out "$OUT" --sizes 390,1280 --aria --axe --targets --steps ../../skills/design-critique/flows/US-NN.mjs /
   ```
   Each shot gets a `.png`, an `.aria.yml`, an `.axe.json` and a `.targets.json`. The driver hides the Next dev
   badge and stops on an HTTP error, the not-found or error page, or Next's error dialog. Open every PNG: a
   capture showing a spinner, an error or the wrong user is redone, not critiqued. Then clean up:
   `session.sh --db vft_ust --cleanup`; stop the :3003 server only if you started it (stop its background task, or
   the PID `lsof -tiTCP:3003 -sTCP:LISTEN` gave right after it started); and release the lock only if it is yours
   (each command runs in a fresh shell, so set `LOCK` and `MINE` again, as above):
   `[[ $(cat "$LOCK") == "$MINE" ]] && rm "$LOCK"`.
4. **Manifest:** write `$OUT/MANIFEST.md`. Per step: what the user does and what they're after, its files (noting
   phone-only steps), and from the log any wait of 1 s or more (`settle`) and layout shift (`shift`). Planned: the
   ticket path, which shots are "before" (per role) and which "prototype", and which roles or states the ticket
   describes that no shot shows. The manifest carries actions and intent only: the expert path's answers, expected
   wrong turns and UST results stay out, so critics reach their own conclusions.

Done when every step has a clean shot, ARIA snapshot and axe report at each width it exists at, and the manifest
lists them.

## 2. Critique

Spawn all five lenses in **one message** so they run in parallel: `subagent_type: ux-critic`, fresh agents (never a
fork: a fork carries your conclusions). Each prompt is only this brief:

```text
{lens block from lenses.md}

User: {UST persona background for the story's persona; for a ticket, each role it designs for, one line each}
Goal: {story goal; for a ticket, its Problem (or Ask) section in two sentences}
Mode: {live | planned}

Evidence (read all of it): {absolute path to MANIFEST.md}, and the files it lists.{planned: " The design: {absolute path to the ticket}."}
Design principles: {absolute path to .scratch/ui-makeover/spec.md}, section "Principles".
Reference look: {the same file, section "Why the workspace works"; for the committees workspace's own steps: "none: the committees workspace is the subject here, not the standard". A flow that crosses both names the steps for each.}
Settled decisions: the same file, section "Decisions".
Accessibility level: WCAG 2.1 AA, plus 2.2's target size (accessibility/01 hasn't decided the level).
Domain glossary: {absolute path to GLOSSARY.md}.
```

## 3. Verify and merge

For **every** finding, open the cited file and find the element. A claim that something is missing holds only when
no part of that step shows it. Contrast and size marked "suspect" are kept only when the axe report or the
shot's `.targets.json` confirms them. ARIA snapshots omit `aria-current` and false states (`expanded=false`): a
claim that a state is missing holds only after checking the code. Drop a finding (into the Dropped table, with the reason) when
it isn't in the evidence, re-argues a settled decision, or gets the domain wrong. Where a critic infers behaviour
the shots can't show ("there's no way to undo this"), check the code or the app before keeping it. Merge duplicates
across lenses: a problem raised by several lenses is stronger evidence, so list them all.

Live: then read the story's UST run files (most recent set) and fill the UST column, and list the persona wrong
turns on this flow that no finding explains: those show a lens gap.

Done when every critic finding is in Findings or Dropped, each kept one checked against its evidence.

## 4. Write and act

Write the critique file from [findings-template.md](findings-template.md) and commit it to the `.scratch` repo
(`git -C .scratch add design-critique/runs/<date>/<target>.md && git -C .scratch commit -m "design-critique: <target>"`).
Tracker conventions: `docs/agents/issue-tracker.md`.

- **Live:** for each finding of severity 2 and up, first search `.scratch/*/issues/` for a ticket that covers it
  (accessibility findings often match `.scratch/accessibility/issues/`) and add a dated Comment there. File the
  rest as `needs-triage` tickets grouped by theme, in the effort that owns the area (`ui-makeover` for layout and
  visual, `accessibility`, the feature's own folder), else in `.scratch/design-critique/issues/`. Parallel sessions
  share the tracker: pick the next free `NN`, re-list the folder just before committing, and commit each ticket as
  soon as it's written.
- **Planned:** add one dated Comment to the ticket with the kept findings of severity 2 and up, and the
  Unspecified list. Leave its Status as it is; when a finding is severity 4, tell the user and recommend
  `needs-triage`.

Report to the user: the top findings, what UST confirmed, and the tickets touched.
