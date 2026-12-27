---
Status: accepted
---

# Calendar Dates are `date` columns in Postgres and `YYYY-MM-DD` strings in code

A Calendar Date (a birth date, an Election Date, a Committee Term's start) has no time and no time zone; `GLOSSARY.md` §Time defines it. JavaScript's `Date` is always an instant, read in some time zone, so a date of birth held as UTC midnight prints as the day before anywhere in the US unless every formatter remembers to use UTC. That mistake, and its mirror image when a date picker's local time is saved, kept coming back.

So a Calendar Date takes a form that can't hold a time:

- **In Postgres**, a `date` column (`@db.Date`), for every Calendar Date the apps use, voter tables included.
- **In code, JSON and the browser**, a `YYYY-MM-DD` string with its own type (a zod brand), so the compiler refuses an ordinary string or a `Date` in its place.
- **Next to Prisma**, a `Date` at UTC midnight, because Prisma returns one for a `date` column and accepts nothing shorter. One function converts on read and one on write.

Instants, such as `createdAt`, stay `DateTime` and are shown in the App Time Zone.

## Considered Options

- **`Date` at UTC midnight everywhere.** The fewest changes, and mostly what the code did before. Rejected: nothing in the type tells a birth date from a creation time, so the rule holds only while everyone remembers it.
- **`Temporal.PlainDate`.** The right type in principle. Rejected for now: it needs a polyfill and still has to become a string to reach the browser. Strings convert to it easily if that changes.
- **Text columns.** Prisma would return the string directly. Rejected: Postgres would accept 31 February, and changing the columns would break the running code until the new code deployed.
- **`DateTime` on the voter tables, with a check that each value is at midnight.** This avoids rewriting about four million rows. Rejected: a short one-time pause is worth having one rule for every table.
- **A Prisma extension that converts on read.** Not needed yet. Writes, filters and raw SQL would still need the explicit functions. It can be added later without changing the columns or the type.

## Consequences

- The database refuses a second election on the same Calendar Date.
- Changing a column to `date` drops the time from existing rows and keeps their UTC day.
- Dates compare and sort with plain `<` and `>`.
- The brand doesn't catch everything: `new Date(calendarDate)` still compiles and brings the bug back, so that needs a lint rule.
- Every write must go through the conversion function, because the compiler doesn't catch a skipped one. An unconverted string fails when it runs. A `Date` with a time is silently saved as its UTC day: 8:30pm Eastern on November 3 becomes November 4.
- Dates in existing audit log rows won't be rewritten, and older ones are full ISO strings. Code that reads dates from them must accept both formats permanently.
- Moving to this takes several PRs, so until they have all merged some columns are still timestamps and some code still passes Calendar Dates as `Date`. The points above describe the finished state.
