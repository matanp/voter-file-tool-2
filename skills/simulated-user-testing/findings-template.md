# Run file template

One file per run: `.scratch/user-story-testing/runs/<date>/<story>-<model>-<view>.md` (`<date>`: SKILL.md) (e.g.
`US-01-sonnet-m.md`). Text only. Screenshots, if saved, go in `.scratch/user-story-testing/data/<date>/<run-id>/`.

Voters are described, never named ("the candidate", "a member in ED 3"). Personas sometimes write names in their
reports: replace every voter name, address, phone number and email before committing the file. Leave out the
signed-in user's name and email (the session response holds them).

Copy the skeleton below and keep the sections in this order.

````markdown
# <story> <model> <view> (<run-id>)

## Goal

<one word from: opened | done | generated | partly | gave up>: <one sentence>

<!-- opened: file stories, every file opened. done: other stories, the story's success criteria met.
     generated: file stories, files made but not all opened. Use these words only. -->

## Brief

```text
<the brief exactly as sent>
```

## Persona report

<step log, wrong turns, words that confused it; as the persona wrote them, names replaced>

## Survey

| # | Item | Score | Why |
| --- | --- | --- | --- |
| 1 | I knew where to start. | | |
| 2 | I knew whether it had worked. | | |
| 3 | I found everything I needed in one place. | | |
| 4 | I could do this again without help. | | |
| 5 | Overall, how easy was this task? | | |
| 6 | I knew which part of the county this covered. | | |

## Interview

**Q1.** <question>
**A.** <answer>

## Scatter

| Key question | Places that answer it (expert path) | Where the persona found it, or "not found" |
| --- | --- | --- |
| <one row per key question in the story file> | | |

## Metrics

| Metric | Naive | Expert | Gap |
| --- | --- | --- | --- |
| Clicks (transcript, minus field focus) | | | |
| Typed fields (transcript) | | | |
| Model calls (whole agent) | | | |
| Input tokens (cache read / cache write / uncached) | | | |
| Output tokens | | | |
| Persona wall time: run / total | | | |
| PostHog clicks / typed fields | | | |
| PostHog route changes / distinct surfaces | | | |
| PostHog rage clicks / exceptions | | | |
| Wrong turns | | | |
| Gave up (y/n) | | | |
| Clarity 1–5, with reason | | | |
| Completeness (Implemented, Partially Implemented, Implemented with Bugs/Risks, Not Implemented) | | | |
| M only: blocked / painful / fine | | | |
| Tool calls outside the allowlist | none | | |

<any PostHog vs transcript difference not explained by the known ones>

## Orchestrator notes

<findings; each bug with where on screen the persona saw it; the DB check for write stories>
````
