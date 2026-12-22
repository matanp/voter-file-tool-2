# Per-story prep

Each story's prep lives in `.scratch/user-story-testing/prep/<US-NN>/` (private tracker; voter data is fine there) and
is **frozen**: re-runs reuse it, so a later run measures the app against the same yardstick. Change it only when the
UI changed under it, and then say so in the expert file's Changes line.

| File | Needed | Read by |
| --- | --- | --- |
| `expert.md` | always | you (Goal scoring, scatter), `run-finish.sh` (`expert_clicks`), `preflight.sh` (checks the four keys) |
| `brief.txt` | always | `run-start.sh` fills `{screen}` and `{start_url}` and prints it; you fill `{tab_id}` |
| `state.sh` | if the story needs state the base lacks | `run-start.sh`, after the reset |
| `check.sh` | write and report stories | `run-finish.sh`: the DB check |
| fixture files | if the brief hands the persona one (US-10's letter) | the persona, via `file_upload` |

## `expert.md`

````markdown
---
expert_clicks: {d: 8, m: 9}          # after removing detours; typed fields not counted
typed_fields: {d: 1, m: 1}
goal_rule: >-
  done = the resignation is reported on that member with the letter's date AND the persona can say the member stays
  on until confirmed. partly = reported but wrong date, or can't say. blocked-by-tools = stopped at the upload.
criteria:                            # every success criterion in the story file, classified
  - {criterion: "resignation reported with the letter's date", reachable: true}
  - {criterion: "letter attached", reachable: true, note: "file_upload + prep/US-10/resignation-letter.pdf"}
fixture_checklist:
  dates_coherent: "letter 11/24, received 11/24; no 'submitted' dates after the story's meeting"
  target_not_first: "member is seat 3 of 4 in ED 5"
  base_noise: "ED 1 has 2 pending items from the base"
  brief_read_for_instructions: "checked: no sentence tells the persona what to do"
walked: 2026-12-01 at <build stamp>
---

# US-NN expert path

Changes: <date: what changed and why; "none" on a first walk>

## D
1. <step> (clicked)
2. <step> (UNVERIFIED: inferred from code, not clicked)

## M
...

## Key questions: where each is answered
| Key question | Places |
| --- | --- |
````

Rules:
- **Walked, not inferred.** Mark any step you didn't click through `UNVERIFIED`. Count `expert_clicks` from the walk
  after removing your own detours. Recheck every factual claim (weights, eligibility, which committees can take a
  candidate) against the DB and the code that computes it.
- **The Goal rule is written before the first run** and doesn't change after an interview. If an interview shows the
  rule was wrong, finish the set on the old rule and change it for the next set, in the Changes line.
- **Criteria are classified up front** as reachable with the persona's tools or not. One that isn't reachable can't
  make a run `partly`; a run stopped there is `blocked-by-tools`.
- **Fixture checklist**, every item answered: timestamps hang together with the story's dates (backdate as US-15's
  `state.sh` does); the target isn't conveniently first in a list a user would have to search; the base noise the
  persona will see; the brief read once for any sentence that tells the persona what to do.
  Record which rows are the fixture in `expert.md`, and use the same ones for every run of the story.
- **Candidate voters** (US-01) have to look right to a person who knows the county, not only pass the app's rules:
  - passes every hard check in `apps/frontend/src/lib/eligibility.ts` for one of the Leader's EDs with an open seat
    (registered, enrolled DEM, right AD, not already a member or submitted)
  - lives in the committee's town: `townCode` maps to the committee's `cityTown` in
    `apps/frontend/src/lib/lted/monroeTownCodes.ts` (Rochester is 080). `city` is only the postal city, and LD 17 also
    covers Irondequoit (040), so a Rochester-postal voter can live out of town; a persona who knows the town stops there.
- **Keep the walk small in context**: query with `find`, not whole-page `get_page_text`, and don't Read whole PDFs
  (check a report's file with `check.sh` instead).

## `brief.txt`

The brief from SKILL.md §2 with the story's facts filled in and `{screen}`, `{start_url}`, `{tab_id}` left as
placeholders. Write dates as `{day N}` (N days ago, printed like "December 18, 2026"), matching `day N` in `state.sh`.

## `state.sh` and `check.sh`

Bash scripts that start with:

```bash
#!/bin/bash
set -euo pipefail
source "${UST_LIB:?run this from run-start.sh, which sets UST_LIB}"
```

`UST_LIB` is `skills/simulated-user-testing/lib.sh`: `q` (SQL on vft_ust from stdin), `post`/`get` (as a session),
`mid` (active-term membership id), `day N` (the date N days ago; never write a fixed date), `active_term`, `tok_leader`, `tok_admin`. Act through the API as the user who would
have acted, then backdate with SQL.

- `state.sh` runs after the reset. Don't reset or clean sessions in it: `run-start.sh` does both. To start the
  persona somewhere other than `/`, print `START_URL=<url on http://ust.localhost:3003>`.
- `check.sh` gets `RUN_START` (UTC), `RUN_ID` and `RUN_REPORTS` (paths of report files saved during the run). Print
  the evidence and exit 0 for pass, 1 for fail. For a report story, check the saved file's contents here.
