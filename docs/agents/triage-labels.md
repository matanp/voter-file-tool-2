# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual strings used in this repo's issue tracker.

This repo tracks issues as local markdown files (see `issue-tracker.md`), so these are not tracker labels: each string is recorded as the value of a `Status:` line near the top of the issue file, e.g.

```markdown
# 03 - Committee term editing rejects overlapping ranges

Status: ready-for-agent
```

| Label in mattpocock/skills | Value in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), write the corresponding value from this table into the issue's `Status:` line.

A ticket we've decided to leave for now is `Status: deferred`, and must say what would make us pick it up again, on its
own line under the status:

```markdown
Status: deferred
Reopen when: the first upstream sync that breaks something the typecheck missed
```

Skip deferred tickets when picking work. When the trigger happens, set the status back to `needs-triage` and remove the
`Reopen when:` line.

A finished ticket of any kind is marked `Status: resolved`. Don't use `done`, `closed` or similar.

`/wayfinder` also uses `open` (unclaimed) and `claimed` on wayfinding tickets; those are separate from this vocabulary.

Edit the right-hand column to match whatever vocabulary you actually use.
