# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in `.scratch/`.

## Where the tracker lives

- **One live copy**, in `/Users/Shared/vft-tracker` on the maintainer's Mac. `.scratch` in the main checkout is a
  symlink to it, and in every other worktree a symlink to the main checkout's, so all agents read and write the same
  files. This repo ignores `.scratch`. Use the `.scratch` path in commands: some tools recognize tickets by it.
- **Who can read it.** The `claudecode` macOS user can read the tracker but can't write it: whoever can change a repo's
  git hooks or config can run code as the person who uses it. Keep secrets out. `.claude/` and the `data/` folders
  are closed to `claudecode`; run `chmod 700` on any new `data/` folder.
- **Edits take effect immediately.** They aren't tied to a branch or a PR. Never `git add` `.scratch` to this repo.
- **`.scratch` is its own git repo** (private, `origin` is `opensource-politics-docs`).
- **Commit every tracker edit as you make it**, directly, with no branch, PR or approval:
  `git -C .scratch add <your files> && git -C .scratch commit -m "<effort> NN: <summary>"` (for a spec, map or new
  effort with no ticket number, use `<effort>: <summary>`). Add your own files by
  path, never `-A`: other sessions may have edits in progress. Don't push: the `pre-push` hook pushes the tracker
  whenever this repo is pushed to `origin`, by the user or by an agent opening a PR. If `.git/hooks/pre-push` is missing in the main checkout, tell the
  user to install it (see setup below).
- **Never discard tracker files you didn't write.** No `checkout`, `restore`, `stash`, `reset` or `clean` on another
  session's changes. Leave them for that session, or for wrap-up to report.
- **Hooks (every machine, once):** in the main checkout, `cp scripts/git-hooks/post-checkout
  scripts/git-hooks/pre-push .git/hooks/`. Git shares them with every worktree. Re-copy after either file changes.
- **Fresh clone:** also link the main checkout's `.scratch` to the live copy, `ln -s /Users/Shared/vft-tracker .scratch`.
  On another machine, `git clone <private tracker repo> .scratch` there instead (needs access), then turn on its
  format check: `git -C .scratch config core.hooksPath .githooks`.
- **The format check** refuses a tracker commit that adds a malformed `Status:`, `PR:` or `## Reviews and QA` line, a
  `deferred` ticket with no `Reopen when:` line, a ticket number already taken, a malformed handoff block (see
  "Handoffs"), or a decision with a part missing (see "Decisions"). Fix the lines it names and commit again; don't
  use `--no-verify`.
- **Missing symlink?** Run `scripts/link-scratch.sh` from the worktree. With the hook installed, a new worktree
  gets it automatically. A real `.scratch` folder in a worktree means its branch predates the untrack and its copy is
  stale. Don't trust it; rebase the branch onto `main`, resolve `.scratch` delete conflicts with `git rm`, then run
  the script.
- **Remote agents** (cloud sessions, remote-isolation subagents) don't get the tracker. Paste the ticket into their
  prompt.
- **Worktree-isolated agents** (`isolation: "worktree"` subagents) can read the tracker through the symlink but
  can't write or commit it: Claude Code's isolation guard refuses.
  Have them report ticket changes back to the parent session, which writes and commits them. Their worktree may
  also lack the symlink; they can run `scripts/link-scratch.sh` to read tickets.
- **Don't check out a pre-untrack branch in the main checkout.** Git overwrites ignored files when it switches
  branches, so it would replace the `.scratch` link with that branch's stale copy, and switching back deletes it. Use a
  worktree for old branches. To update `main` there, run `git fetch` then `git checkout -B main origin/main`.
  For the same reason, never run `git clean -x` or `-X` in the main checkout.
- **Search it by path.** `.scratch` is gitignored, so repo-wide `rg` and the Grep tool skip it. Search
  `.scratch/` explicitly.
- **Look up state with `.scratch/bin/tickets`** (read-only) before piecing it together with `git` and `gh`:
  - `facts [<PR, effort/NN or branch>]`: is it merged, passing checks, reviewed at its latest commit, blocked, owed a production
    check, unpushed, or open in another session? With no target, it reports on the current checkout.
  - `status [<effort>]`: tickets by status, open PRs, what is ready but blocked, and what merged but isn't resolved.
- **Voter data.** The tracker repo is private, so tickets may quote voter data; keep it out of this public repo.
  Large local output (screenshots, exports, run output) goes in a `data/` folder, which the tracker repo ignores.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file
- Triage state is recorded as a `Status:` line near the top of each issue file (see `triage-labels.md` for the role strings)
- Comments and conversation history append to the bottom of the file under a `## Comments` heading

## Decisions

Write a decision Matan made with the question and the answer on lines of their own:

```
- **Decided (Matan, 2026-12-26, session de2c5b18):** <the decision>
  Asked: <the question or proposal Matan answered, copied>
  Matan: <the exact words>
```

- **Anything Matan didn't say**, your own recommendation included, is "proposed, not confirmed".
- **Session:** the first 8 characters of the id of the session where Matan said it, which may not be yours.
- **`Asked:`** is copied from what the agent wrote just before that answer. Write `Asked: nothing` only when Matan wasn't
  answering anything; a "yes" always has a question.
- **`Matan:`** is copied too, typos included, from what Matan typed or picked in a question dialog. Text Matan pasted and prompts
  from other agents don't count.
- **Answers saved on a page:** write `Page: https://claude.ai/artifact/<id>` in place of `Matan:`.
- **Layout:** each field once, on its own line right under the decision. A long value can wrap. An example of the format
  goes in a code block, or it is checked too.
- **The format check only sees that the parts are there.** It doesn't look the words up, so check them yourself: that Matan
  said them, that they answer that question, that they support the decision, and whether it changes an earlier one.

## Filing what an agent finds

- **The user picks.** Findings from a review, audit, scan, test run or simulated-user run go in one report, grouped by
  theme with the most important first. Ask which to file, and create tickets only for those. The rest stay in the
  report.
- **Exception: security and data loss.** File a finding that could expose data, bypass access control, or lose or
  corrupt data straight away as `needs-triage`, and say so in the report.
- **Search first.** If a ticket already covers the finding, add the new evidence to that ticket. If that ticket is
  `wontfix`, leave it closed and say so in the report.
- Work the user asked to have ticketed needs no second yes.

## PRs, reviews and QA

- **`PR:` line.** When you open a PR for a ticket, add `PR: #N` on its own line under `Status:`, and commit it in
  `.scratch`. More PRs go on the same line: `PR: #206, #209`. `herdr-whois` and `/wrap-up` read it to link the ticket
  to its PRs.
- **`## Reviews and QA`.** Every review or QA event adds one line to this section of the ticket, newest last.
  The session that ran the review or QA writes the line when it finishes, and commits it:

  ```
  ## Reviews and QA
  - 2026-12-18 · code-review high · PR #206 @ 4a884baa · session 35e4d8d3 · fix(build) · 3 findings, 2 fixed, 1 → ticket 44
  - 2026-12-19 · chrome QA (preview) · PR #206 @ 9c1e02f1 · session cc513cf1 · pass · notes: <link to results file>
  - 2026-12-20 · prod QA · PR #206 @ 7be20d43 · session cc513cf1 · pass · after merge
  ```

  Fields are separated by ` · `: date, what ran, the PR and the commit SHA reviewed (`@ <sha>`), `session <id>`
  (the first 8 characters of `$CLAUDE_CODE_SESSION_ID`), the outcome, then free text.
  - **Outcome** is exactly one of `pass`, `fix(build)` (the code needs changes), `fix(spec)` (the ticket itself is
    wrong or ambiguous) or `escalate` (needs the user's decision). Scripts read the newest one
    (`herdr-whois --outcome <effort>/NN`), so put nothing else in that field.
  - **Always include the PR and the SHA**, so a reader can tell whether the review still covers the PR's head. For QA
    after a merge, use the merge commit's SHA.
  - **Use the session id, not the pane**: a session can be reopened later; a pane id means nothing by then. Reopen it
    with `claude -r <full id>`. The full id is the name of the transcript that starts with the short one:
    `ls ~/.claude/projects/*/<short id>*.jsonl`.
  - **One line per event.** Put full findings in a results file or the ticket's `## Comments`, and link to them.
  - Put the section above `## Comments`. Older tickets log reviews under other headings; leave those alone and use
    this section from now on.
- **PR with no ticket:** post the same line as a PR comment, `gh pr comment <n> --body '<line>'`.
- **Built-in `/code-review` can't write the line itself**, so whoever runs it does. Our own review and QA skills
  write it themselves.
- **Find a ticket's or PR's sessions** with `herdr-whois <effort>/NN`, `herdr-whois <PR>` or `herdr-whois <branch>` (herdr-tooling).
  `herdr-whois --audit --session <id>` lists a session's reviews that have no line yet.

## Handoffs

A handoff is written context that a later session, or the user, has to pick up: a file of its own, a section of a plan or
a ticket comment. Write it wherever it belongs, with this block directly under its heading:

```
Handoff: pending
Next: agent
When: the three spinoffs finish
Start: /Users/matan/Documents/vft-ust-walks, claude-with ph ch
```

- **`Next:`** is `agent` (start a session) or `matan` (a decision or action of the user's). A pending handoff needs it.
- **`When:`** (what it waits for) and **`Start:`** (folder, launch command) are optional and may wrap onto more lines. Put
  a blank line after the block.
- **The session that finishes the work marks it done,** in the same commit as its other tracker edits:
  `Handoff: done · 2026-12-26 · PR #347`. The date and result are optional, but go together. The other lines can stay.
- **If you pick one up and stop partway,** leave it `pending` and update its text. There is no "taken" state.
- **A pointer isn't a handoff.** A comment that only links to a handoff gets no block, so each is listed once.

`.scratch/bin/tickets handoffs [<effort>] [--json]` lists the pending ones, oldest first, with a prompt to paste for each
`agent` one. It also names sessions where the user's prompt gave the file's path. That can be a mention, so check before
treating the handoff as picked up.

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/` (creating the directory if needed), then commit it in `.scratch`.

## When a skill says a PR closes a ticket

A PR can't close a ticket here. After the PR merges and passes its production check, set the ticket's
`Status: resolved` and commit it in `.scratch`. Until then, a built but unmerged ticket is `ready-for-human`.

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `.scratch/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed`, save, and commit it in `.scratch` before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, append a context pointer (gist + link) to the map's Decisions-so-far in `map.md`, then commit both files in `.scratch`.
