# Critique file template

One file per target: `.scratch/design-critique/runs/<date>/<target>.md` (`US-08.md`, `ui-makeover-09.md`). Text
only; evidence stays in `data/`. Describe voters, never name them.

````markdown
# <target>: design critique (<date>)

Mode: live | planned. Checkout: <branch @ sha>. Critics: <lenses> on <model>.

## Evidence

<manifest: each step, what the user is doing, its files. Planned: ticket, spec sections, before/prototype shots.>

## Findings

| # | Sev | Lens(es) | Step / screen | Problem | Fix | UST |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 3 | interaction, content | 02 committees, 390 | ... | ... | seen: us08-sonnet-m step 4 |

<!-- Sev: start from the highest a critic gave; lower it when the evidence shows less impact (another cue carries
     the same information, a target passes on spacing) and say why in Problem. Lens(es): every lens that raised it.
     UST: "seen: <run-id> step n" when a persona stumbled there, "not seen" when runs passed through cleanly,
     blank when no runs cover the step. Planned: leave the column out. -->

## Keep

<what critics said works, merged>

## Unspecified

<decisions a planned design leaves to the builder; checks the evidence couldn't show (focus, keyboard)>

## Dropped

| Critic | Claim | Why dropped |
| --- | --- | --- |

<!-- not visible in the cited file | contradicts a settled decision | duplicate of #n | outside the lens and
     already covered | wrong about the domain -->

## UST stumbles no critic explained

<live only: persona wrong turns on this flow with no matching finding: gaps in the lenses>

## Actions

<tickets filed or commented, with paths>
````
