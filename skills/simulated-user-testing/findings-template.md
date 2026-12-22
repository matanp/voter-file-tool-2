# Run file template

One file per run: `.scratch/user-story-testing/runs/<set>/<story>-<model>-<view>[-<tag>].md` (`<set>`: SKILL.md), e.g.
`US-01-sonnet-m.md`. `run-finish.sh` writes it from this template with the measured fields filled in. Text only:
screenshots and report files go in `.scratch/user-story-testing/data/<set>/<run-id>/`.

Voters are described, never named ("the candidate", "a member in ED 3"). Personas sometimes write names in their
reports: replace every voter name, address, phone number and email before committing the file. Leave out the
signed-in user's name and email (the session response holds them).

## Front matter

The front matter is the record. `ust_runs.py tables <set-dir>` builds `tables.md` (progress, per story, per model,
tickets) from it. Never edit `tables.md` by hand or with a regex; fix the run file and regenerate.
`ust_runs.py check <run-file>` validates a file and prints its computed clarity.

| Field | Who fills it | Value |
| --- | --- | --- |
| `run_id`, `story`, `model`, `view`, `started` | run-finish | from run-start's state |
| `model_id` | run-finish | the exact model from the transcript, e.g. `claude-sonnet-5-5`. `model` is only the alias, which moves to newer models |
| `goal` | you | `done` (story's success criteria met), `opened` (file story, every file opened), `generated` (file story, files made, not all opened), `partly`, `gave-up`, `blocked-by-tools` (stopped by a tools limit, not the app: SKILL.md, Tool limits). Scored by the story's frozen Goal rule in `prep/<story>/expert.md` |
| `db_check` | run-finish | `pass` / `fail` from `prep/<story>/check.sh`, or `n/a` |
| `survey` | you | the six scores in order, e.g. `[4, 3, 2, 4, 3, 5]` |
| `clicks`, `focus_clicks`, `typed_fields`, `form_inputs`, `enter_submits`, `screenshots_per_click`, `blind_text_reads` | run-finish | from the transcript. `clicks` excludes clicks that only focus a field before typing |
| `expert_clicks` | run-finish | from `prep/<story>/expert.md` for this view |
| `wrong_turns` | you | count of steps the persona backtracked from, or that weren't what it wanted (from the step log) |
| `workaround` | you | `true` if it reached the goal only by a route a user shouldn't need (typed a URL, used another screen's export) |
| `env_stalls` | you | count of stalls the stack caused (timeouts, dead clicks, slow pages). Treat timing findings in a run with stalls as suspect |
| `model_calls`, `tokens_run`, `tokens_followup`, `duration_run_s`, `duration_total_s` | run-finish | usage split at the survey: run vs survey+interview |
| `outside_allowlist` | run-finish | tool calls outside the agent's allowlist (should be `[]`) |
| `forwarded_messages` | run-finish | count of the user's messages to you that the persona could read (SKILL.md, Known caveats) |
| `posthog` | you | the PostHog query's six numbers, or `n/a` if PostHog wasn't available (`check` reports any left empty) |
| `method` | run-finish | skill commit (`+dirty` if uncommitted), `prod`/`dev`, build stamp |
| `tickets` | you | tracker refs this run produced or confirmed, e.g. `[committees-workspace/48]` |
| `clarity_override` | you, rarely | `{score: N, reason: "..."}` when the computed clarity is wrong for this run |

Clarity is computed, not judged (SKILL.md §5), so it has no field unless overridden.

## Body

Keep the sections in this order. run-finish copies everything between the markers.

<!-- body -->
# <run-title>

## Goal

<one sentence on the outcome; the word itself is the front matter's goal>

## Brief

```text
<the brief exactly as sent>
```

## Persona report

<step log, wrong turns, words that confused it; as the persona wrote them, names replaced>

## Survey

| # | Score | Why |
| --- | --- | --- |
| 1 | | |
| 2 | | |
| 3 | | |
| 4 | | |
| 5 | | |
| 6 | | |

## Interview

**Q1.** <question>
**A.** <answer>

## Scatter

| Key question | Places that answer it (expert path) | Where the persona found it, or "not found" |
| --- | --- | --- |
| <one row per key question in the story file> | | |

## Notes

<findings, each bug with where on screen the persona saw it; the DB check's evidence; run-finish's flags worth a
word (blind text reads, repeated coordinates); any PostHog vs transcript difference beyond the known ones (SKILL.md
§5); M only: blocked, painful or fine>
<!-- end body -->
