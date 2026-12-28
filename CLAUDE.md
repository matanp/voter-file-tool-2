# Agent Guidance

Before changing or reviewing authentication, authorization, privileges, or role-gated UI, read [skills/auth-check-patterns/SKILL.md](skills/auth-check-patterns/SKILL.md).

Before adding or extending report types, read [skills/adding-reports/SKILL.md](skills/adding-reports/SKILL.md).

Before running or adding simulated user tests (`user-stories/`, the `ux-persona` agent), read [skills/simulated-user-testing/SKILL.md](skills/simulated-user-testing/SKILL.md).

When you ship a performance fix, add its before-and-after numbers to `.scratch/performance-history/README.md`. Take the "before" ahead of the merge.

Shared packages that client components import, such as `shared-validators`, may import only types from the root of `@voter-file-tool/shared-prisma`. A runtime import or re-export pulls Prisma Client's Node code into the browser build and breaks it. Browser code that needs a runtime helper from it uses a separate entry point that imports only types from Prisma, as `shared-prisma/committeeResidency` does.

A downstream copy of this repo runs on the commands in `scripts/local/`, and its agent relies on their options, output and exit codes. Before changing how one behaves, read [scripts/local/README.md](scripts/local/README.md).

## Code comments

Leave most code uncommented. A comment earns its place by telling the reader what the code can't: a rule, an invariant, an outside quirk, a measured reason, or what a plausible edit would break.

- **Reason in words, inline.** A path to a tracked file may follow it. Ticket, plan, decision, PR and bare SRS numbers belong in the PR or commit message; `.scratch` is private, so they lead readers of this public repo nowhere.
- **Once, where it applies.** Repeat a rule only where someone could break it without seeing the first place.
- **Docs on functions, fields and types** state a unit, format, null meaning, limit or consequence that the name and type don't show. Otherwise leave the doc out, `@param` and `@returns` included.
- **Present tense.** Describe what the code does today; history lives in git.
- **Check the claim.** "Atomic", "idempotent", "only", "always" and "never" must hold with two concurrent callers and at every call site.
- **Unknown reason:** ask the user or say so in the PR. Write only reasons you can source.
- **Suppressions and surprising casts** carry a short reason. A `TODO` says what is wrong and when it matters.

When you change code, update or delete the comments that describe it. Leave the comments as they are in applied migrations (Prisma checksums them), and in `main.tf`'s `user_data` block and the files templated into it (a change there can replace the production report server).

## Browser QA on deployed sites

When driving a browser against production or a Vercel preview, open every new tab's first URL with `?qa_agent=1` (e.g. `https://opensourcepolitics.online/?qa_agent=1`). The flag tags that tab's PostHog events so the project's test-account filter drops them from analytics. It sticks to the tab across navigations, so you don't need it on every URL, only the first one in each new tab.

### Generating reports in production

When a production check needs a report, generate it without asking. It adds a row to the signed-in user's Reports list and a file in storage, and leaves voter and committee data alone.

- **Never run a voter import.** It goes through the same endpoint and job queue, but it changes voter records.
- **Keep it small:** one report at a time, with the narrowest scope that proves the check. The report server is short on memory, so go countywide only when size is what you're checking.
- **PDF by default.** Opening an XLSX downloads voter data to the user's machine, so use one only when the check is about XLSX. Before clicking a report row, read its link's extension (`new URL(a.href).pathname`): PDFs open in a tab, XLSX files download at once.
- **Absentee reports** need a CSV upload: use made-up rows.
- **Name it `QA PR<N> <what>`**, keep it private, and name it in your result so the user can delete it. Use Try again, rename and delete only on reports you generated.
- **Wait for any report-server deploy to finish.** If a report fails, find out why before trying once more.
- **This repo is public:** keep voter details out of PR text and screenshots.

## Vercel previews

Vercel deploys `main`, plus branches named `preview/...`; other branches and their PRs get no preview (`apps/frontend/vercel.json`). To preview the current commit:

```sh
commit=$(git commit-tree 'HEAD^{tree}' -p HEAD -m preview) &&
  git push -f origin "${commit}:refs/heads/preview/<slug>"
```

This pushes an empty commit on top of `HEAD` without touching your branch. Name the slug after your branch, because `-f` replaces whatever is on that preview branch. Keep the `&&`: with an empty `commit`, the push would delete the preview branch. A plain `HEAD:preview/<slug>` gets no preview if that commit was already pushed to another branch, because Vercel skips commits it has seen.

Each push there uses one of the 100 deployments a day that production shares, so make one only when the user or a ticket asks for it. Delete the remote branch when done.

## Pushing and PRs

Agents push and open PRs on their own; the user merges.
This covers work the user has told you to build. It isn't permission to start.

- **When:** once the work is committed and the checks relevant to the change pass (the affected tests, plus typecheck/lint), push the feature branch and open a PR without asking. Don't ask for confirmation first.
- **Draft or ready:** open a normal PR when the work is finished. Open a draft only when something known is left (a failing or skipped test, a deferred piece), and say what in the PR body.
- **Merging:** never merge unless the current request explicitly says to merge that PR.
- **Never push to `main`.** Use `--force-with-lease` only on your own feature branch. The one exception is `-f` to a `preview/...` branch, as above.
- **Existing PRs:** before pushing more commits to a branch with a PR, check `gh pr view <N> --json state`. If it's merged or closed, open a new PR instead of pushing to the dead one.
- **Unpushed commits:** if you stop with local commits that an open PR doesn't include yet, say so plainly.

This doesn't cover the `.scratch` tracker repo: commit to it freely (see "Issue tracker" below), but never push it yourself. The `pre-push` hook pushes it whenever this repo is pushed to `origin`, so your PR pushes carry your tracker commits along.

## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature-slug>/`: one live, untracked copy shared by every worktree, with its own git repo. See `docs/agents/issue-tracker.md`.

Commit every tracker edit as you make it: `git -C .scratch add <your files> && git -C .scratch commit -m "<effort> NN: <summary>"`. No branch or PR, and don't push it: any push of this repo to `origin`, yours or the user's, pushes the tracker too. Never check out, restore, stash, reset or clean tracker files you didn't write. Worktree-isolated subagents can't write the tracker; they report ticket changes to the parent session instead.

### Triage labels

The five canonical triage roles, used as-is (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), recorded as a `Status:` line in each issue file. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
