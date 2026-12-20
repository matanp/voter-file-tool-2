---
name: whole-app-report-server-performance-review
description: Run a findings-only performance review of the report server in voter-file-tool (slow reports, jobs waiting in the queue, PDF and XLSX memory, imports, database fetches behind reports). Use when asked for a report-server performance review or audit, why reports are slow or won't scale, or a WHOLE_APP_REPORT_SERVER_PERFORMANCE_REVIEW deliverable. For slow pages use whole-app-performance-review; for one known slowdown use diagnosing-bugs.
---

# Whole-App Report Server Performance Review

**Base workflow:** [whole-app-review](../whole-app-review/SKILL.md)  
**Methodology (limits, evidence labels, severity rubric, job traces, measuring, final checklist):** [WHOLE_APP_REPORT_SERVER_PERFORMANCE_REVIEW_METHODOLOGY.md](../../docs/review/WHOLE_APP_REPORT_SERVER_PERFORMANCE_REVIEW_METHODOLOGY.md)

## Run

```bash
MODEL_SLUG=<your-model-slug> pnpm review:freeze report-server-performance
pnpm review:scans report-server-performance
pnpm review:report-matrix
```

Prefix, axis, scan profile, and methodology doc resolve from `scripts/review/vectors.conf`.

## Order of work

1. Freeze and scan. Start `scripts/review/perf-report-server.sh build` now; it takes a few minutes.
2. Ask the maintainer for the production job times (the query is in the methodology), then carry on without waiting.
3. Trace every job type, then work the lanes. Subagents may read code in parallel.
4. With no subagents running, measure the top candidates, including overlapping jobs.
5. Read the prior work, recent merges and open tickets.
6. Try to disprove each draft finding. Measure again where needed.
7. Write the deliverable, run the gate, then drop the database.

Read the methodology's *Measurement safety* section before step 4.

## Sub-skill routing

Lane C → [adding-reports](../adding-reports/SKILL.md) for how a report flows from the form to the report server.
Lane A → [auth-check-patterns](../auth-check-patterns/SKILL.md): an opportunity must not move or weaken a scope check.
