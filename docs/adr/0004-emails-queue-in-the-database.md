---
Status: accepted
---

# Emails queue in the database, and the frontend sends them

Every email the app sends starts as a row in `EmailLog`, saved in the same transaction as the change it is about. `EmailLog` is both the queue and the record of what happened. After the commit, `apps/frontend` claims the row, calls Resend and records the result. `apps/report-server` sends nothing.

So an invite can't be saved without its email, a crash can't lose the email, and a slow or broken provider can't undo the invite. Resend is never called while a transaction is open.

- **One row per email.** An automatic retry and an Admin's Resend both reuse the row. Resend's idempotency key is the row's id plus `sendNumber`. A retry keeps the key, so the provider can drop a duplicate. An Admin's Resend adds 1, so it counts as a new email.
- **A short lease.** Sending starts by leasing the row for two minutes. Two senders never hold the same lease, and an email whose sender crashed can be picked up again.
- **Few retries, and no clock of our own.** Each send gets at most three tries, all started within 23 hours of the first, because Resend forgets an idempotency key after 24. Retries run when an Admin opens the invite list, and once a day from Vercel Cron.
- **No secrets in the queue.** An invite's link holds its token, so the row stores the address, the subject and the invite's id, never the email's body or its link. Each try reads them again.

## Considered Options

- **Call Resend straight from the request, with no queue.** Much less code, and for invites alone the copy-link button might be enough of a fallback. Rejected: a crash between saving and sending loses the email with no trace, and report emails will need the queue.
- **Send from the report server.** It is always running, so retries could happen within minutes. Rejected for now: the frontend already handles every event that sends an email, and the report server is short on memory. The mailer has no Next.js imports and the claim query lives in `shared-prisma`, so sending can move there later.
- **Let both apps send.** Rejected: a retry must send exactly the same contents under the same key, so both would have to render identical emails across two React versions.
- **Retry every hour or more often.** Vercel's Hobby plan runs a cron at most once a day, so this needs an outside scheduler. Hourly would be cheap. Every five minutes or less would keep the Neon database from ever suspending, about ten times its cost when this was measured. Rejected while an Admin can see a failure and copy the link.
- **A hosted job queue, such as Inngest or QStash.** It would give prompt retries. Raised only after the design was settled, and not studied in depth. It adds another vendor for a few emails a month, and the change and its email would still need to be saved together.

## Consequences

- If nobody opens the invite list, a retry waits for the daily run, which can come after the 23 hours are up. The email is then marked failed, and an Admin has to resend it. An email that has to arrive on time needs a better clock first.
- Duplicates are unlikely, not impossible. If Resend's answer is lost and an Admin resends, the person can get two copies.
- An email's contents must not change between automatic retries: no current time in a template, and no change to the sender address while emails are waiting. Resend refuses a reused key with different contents.
- The row shows only the latest send. An Admin's Resend clears the earlier error.
- Opening the invite list can send email, and can take a few seconds longer.
- Moving sending to another process means stopping the old sender and letting its leases run out before the new one starts.
- Sent means only that Resend accepted the email. Until delivery webhooks are handled, a bounced email still reads as Sent.
