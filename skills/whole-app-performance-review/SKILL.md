---
name: whole-app-performance-review
description: Run a findings-only whole-app performance and scale review in voter-file-tool (frontend first, covering slow page loads, laggy interactions, request waterfalls, render cost; then the API and database work behind them). Use when asked for a performance review or audit of the app, what is slow or won't scale, or a WHOLE_APP_PERFORMANCE_REVIEW deliverable. For reports and imports on the report server, use whole-app-report-server-performance-review; for one known slowdown, use diagnosing-bugs instead.
---

# Whole-App Performance & Scale Review

**Base workflow:** [whole-app-review](../whole-app-review/SKILL.md)  
**Methodology (axis, evidence labels, severity rubric, journey traces, lane emphasis, measuring, final checklist):** [WHOLE_APP_PERFORMANCE_REVIEW_METHODOLOGY.md](../../docs/review/WHOLE_APP_PERFORMANCE_REVIEW_METHODOLOGY.md)

## Run

```bash
MODEL_SLUG=<your-model-slug> pnpm review:freeze performance
pnpm review:scans performance
```

Prefix, axis, scan profile, and methodology doc resolve from `scripts/review/vectors.conf`.

## What differs from the other vectors

**Start from the UI.** Before the lanes, trace the busiest page loads and interactions from the browser down
to the database, and find which layer holds the wait. Rank a slow query by the UI wait it causes.

**Measure.** Code reading finds candidates; measurements decide what matters. After the lane deep-dives, measure the
top candidates, then label every finding **measured (field)**, **measured (lab)**, or **inferred**. An
inferred finding is Medium at most.

Read the methodology's *Measurement safety* section before starting the app or running any
query: `EXPLAIN ANALYZE` executes the statement, and Next loads env files that can name production.

## Measurement sources

- **Sentry and PostHog** tools may not be loaded in the session. If they're missing, say so under Basis
  and continue with local measurements. Don't add MCP servers.
- **Existing numbers:** `.scratch/page-performance/` has web-vitals and trace baselines for
  `/committees`, with measuring scripts. Read it after the lane deep-dives, so it doesn't steer them, and
  check each number's date against later changes.
- **Local app:** `scripts/review/perf-app.sh` builds and serves a production build on a throwaway database
  (`vft_perf`). Sign in by setting the `authjs.session-token` cookie on `localhost` to the token from
  `apps/frontend/.claude/skills/run-frontend/session.sh --db vft_perf --user local-admin Admin`, or
  `--jurisdiction "ROCHESTER 17" Leader` for a Leader. Don't time pages on that skill's `serve.sh`: it
  runs `next dev` unless given `--prod`, and its database has no query stats.

## Sub-skill routing

Lane A → [auth-check-patterns](../auth-check-patterns/SKILL.md): an opportunity must not move or weaken
a scope check to save a query. Lane C → [adding-reports](../adding-reports/SKILL.md) for how a report
flows from the form to the report server.
