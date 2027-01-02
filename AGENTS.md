# Agent Guidance

Keep this repo's agent guidance in `AGENTS.md` files. Claude Code stops reading this file if a `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` is added beside or above it.

## Always

- **Public repo.** Before committing docs, fixtures, screenshots, or PR and commit text drawn from real data, replace voters' names, birth dates, VRCNUMs, phones, emails and addresses with placeholders, and tell the user what you removed. Town, district and committee names are fine, and so is voter data in the private `.scratch` repo.
- **Databases.** `apps/frontend/.env` can point at production. Never source a `.env`; pass a local `POSTGRES_PRISMA_URL` explicitly. Agents never connect to the production database. Ask before writing to any database, except a throwaway test copy you created.
- **Production site.** Open each new tab's first URL with `?qa_agent=1`, and never run a voter import. Before browser QA on production or a preview, or generating a report in production, read [docs/agents/production-qa.md](docs/agents/production-qa.md).
- **Checks.** With `SKIP_ENV_VALIDATION=1` set: `pnpm test`, `pnpm check:test-types`, `pnpm check:api-routes` and `pnpm --filter voter-file-tool lint`. CI also runs the build, migrations and Postgres tests. Tests use Jest, not Vitest.
- **UI changes** stay minimal: change what was asked, and propose any wider refactor instead of doing it. Client toasts show `readableErrorMessage(error)`, never `error.message`.
- **Shell.** Commands run in zsh: an unquoted `$VAR` isn't split into words, and a glob that matches nothing aborts the command. Quote paths such as `'[committeeListId]'`.

## Read first

- Authentication, authorization, privileges or role-gated UI, to change or review: [skills/auth-check-patterns/SKILL.md](skills/auth-check-patterns/SKILL.md)
- Adding or extending report types (API schema, scoped pages, grid cards, report-server handlers): [skills/adding-reports/SKILL.md](skills/adding-reports/SKILL.md)
- Adding or materially changing tests: [skills/test-type-safety/SKILL.md](skills/test-type-safety/SKILL.md)
- Running or adding simulated user tests (`user-stories/`, the `ux-persona` agent): [skills/simulated-user-testing/SKILL.md](skills/simulated-user-testing/SKILL.md)
- Running a design critique of a flow or a planned UI ticket (the `ux-critic` agent): [skills/design-critique/SKILL.md](skills/design-critique/SKILL.md)
- Changing who can see or change data, where voter data is sent, or how report jobs and imports run: [docs/agents/risk-tiers.md](docs/agents/risk-tiers.md), for the tests the PR needs
- Before merging API, auth, role-gated UI, report, upload, invite, committee membership or audit-log changes: the illegible-bug checklist in [apps/frontend/src/app/api/AGENTS.md](apps/frontend/src/app/api/AGENTS.md)

When you ship a performance fix, add its before-and-after numbers to `.scratch/performance-history/README.md`. Take the "before" ahead of the merge.

## Code comments

Leave most code uncommented. A comment earns its place by telling the reader what the code can't: a rule, an invariant, an outside quirk, a measured reason, or what a plausible edit would break.

- **Reason in words, inline.** A path to a tracked file may follow it. Ticket, plan, decision, PR and bare SRS numbers belong in the PR or commit message; `.scratch` is private, so they lead readers of this public repo nowhere.
- **Once, where it applies.** Repeat a rule only where someone could break it without seeing the first place.
- **Docs on functions, fields and types** state a unit, format, null meaning, limit or consequence that the name and type don't show. Otherwise leave the doc out, `@param` and `@returns` included.
- **Present tense.** Describe what the code does today; history lives in git.
- **Check the claim.** "Atomic", "idempotent", "only", "always" and "never" must hold with two concurrent callers and at every call site.
- **Unknown reason:** ask the user or say so in the PR. Write only reasons you can source.
- **Suppressions and surprising casts** carry a short reason. A `TODO` says what is wrong and when it matters.

When you change code, update or delete the comments that describe it. Leave the comments as they are in applied migrations: Prisma checksums them.

Skills and other agent-facing docs also state current behaviour only, with no dated notes or history. Dated entries belong under a ticket's `## Comments`.

## Pushing and PRs

Agents push and open PRs on their own; the user merges.
This covers work the user has told you to build. It isn't permission to start.

- **When:** once the work is committed and the checks relevant to the change pass (the affected tests, plus typecheck/lint), push the feature branch and open a PR without asking.
- **Draft or ready:** open a normal PR when the work is finished. Open a draft only when something known is left (a failing or skipped test, a deferred piece), and say what in the PR body.
- **Merging:** never merge unless the current request explicitly says to merge that PR.
- **Never push to `main`.** Use `--force-with-lease` only on your own feature branch. The one exception is `-f` to a `preview/...` branch.
- **Existing PRs:** before pushing more commits to a branch with a PR, check `gh pr view <N> --json state`. If it's merged or closed, open a new PR instead of pushing to the dead one.
- **Editing a PR description:** other sessions edit them too. Right before changing one, fetch the live body, change only the sentences you need, and diff old against new before saving.
- **Unpushed commits:** if you stop with local commits that an open PR doesn't include yet, say so plainly.
- **Vercel previews:** only `main` and `preview/...` branches deploy. Push a preview only when the user or a ticket asks for one, as [docs/agents/previews.md](docs/agents/previews.md) describes.

## Tracker and domain docs

**Issue tracker.** Issues and specs live as markdown files under `.scratch/<feature-slug>/`: one live, untracked copy shared by every worktree, with its own git repo. Read [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md) before writing to it.

Commit every tracker edit as you make it: `git -C .scratch add <your files> && git -C .scratch commit -m "<effort> NN: <summary>"`. No branch or PR, and don't push it: the `pre-push` hook pushes the tracker whenever this repo is pushed to `origin`, by you or the user. Never check out, restore, stash, reset or clean tracker files you didn't write. Worktree-isolated subagents can't write the tracker; they report ticket changes to the parent session instead.

**Triage labels.** The `Status:` values a ticket can have, and what each means: [docs/agents/triage-labels.md](docs/agents/triage-labels.md).

**Domain docs.** Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See [docs/agents/domain.md](docs/agents/domain.md).
