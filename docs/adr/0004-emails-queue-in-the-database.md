---
Status: accepted
---

# Emails queue in the database, and the frontend sends them

Every email the app sends starts as a row in `EmailLog`, saved in the same transaction as the change it is about. `EmailLog` is both the queue and the record of what happened. After the commit, `apps/frontend` claims the row, calls Resend and records the result. `apps/report-server` sends nothing.

So an invite can't be saved without its email, a crash can't lose the email without a trace, and a slow or broken provider can't undo the invite. Resend is never called while a transaction is open.

- **One row per email.** An automatic retry and an Admin's Resend both reuse the row. Resend's idempotency key is the row's id plus `sendNumber`. A retry keeps the key, so the provider can drop a duplicate. An Admin's Resend adds 1, so it counts as a new email.
- **A short lease.** Sending starts by leasing the row for two minutes, and the call to Resend gives up after 15 seconds. Two senders never hold the same lease, and an email whose sender crashed can be picked up again. A slow sender can't overwrite the result of whoever took over, except to record that Resend accepted the same send.
- **Few retries, soon and then hourly.** Each send gets at most four tries, all started within 23 hours of the first, because Resend forgets an idempotency key after 24. The first try is part of the request. If it hits a temporary error, the same function tries again about a minute after it has replied. After that, an hourly run from Vercel Schedules tries every email that is due.
- **Checked before each try.** An invite that has been used, deleted or has expired is not emailed.
- **No secrets in the queue.** An invite's link holds its token, so the row stores the address, the subject and the invite's id, never the email's body or its link. Each try reads them again.

## Considered Options

- **Call Resend straight from the request, with no queue.** Much less code, and for invites alone the copy-link button might be enough of a fallback. Rejected: a crash between saving and sending loses the email with no trace, and report emails will need the queue.
- **Send from the report server.** It is always running, so retries could happen within minutes. Rejected for now: the frontend already handles every event that sends an email, and the report server is short on memory. The mailer has no Next.js imports and the claim query lives in `shared-prisma`, so sending can move there later.
- **Let both apps send.** Rejected: a retry must send exactly the same contents under the same key, so both would have to render identical emails across two React versions.
- **Retry only once a day, and when an Admin opens the invite list.** This needs nothing newer than Vercel's daily cron. Rejected: a retry would depend on someone opening a page, and reading a list would send email.
- **Retry more often than hourly.** Vercel's Hobby plan allows every 15 minutes, but that costs about four times as much Neon compute as hourly, and the retry after a minute already covers short failures. Every five minutes or less would keep the database from ever suspending, about ten times its cost when this was measured.
- **A hosted job queue, such as Inngest or QStash.** It would give prompt retries. Raised only after the design was settled, and not studied in depth. It adds another vendor for a few emails a month, and the change and its email would still need to be saved together.

## Consequences

- If the first two tries fail, the next one can be more than an hour away. The email is marked failed after the fourth, and an Admin has to resend it. An email that has to arrive within minutes needs a better clock first.
- The retry after a minute is lost if its function stops early. The row stays queued, so the hourly run picks it up.
- Vercel Schedules is in beta, and on Hobby a run can start up to 15 minutes late. The daily cron stays as a backup. The two can overlap safely, because each email is leased.
- Duplicates are unlikely, not impossible. If Resend's answer is lost and an Admin resends, the person can get two copies.
- An email's contents must not change between automatic retries: no current time in a template, and no change to the sender address while emails are waiting. Resend refuses a reused key with different contents. The email is then marked failed, with a warning that an earlier try may have been sent.
- The row shows only the latest send. An Admin's Resend clears the earlier error.
- Moving sending to another process means stopping the old sender and letting its leases run out before the new one starts.
- Sent means only that Resend accepted the email. Until delivery webhooks are handled, a bounced email still reads as Sent.
