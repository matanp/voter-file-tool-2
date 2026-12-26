import { Prisma, type PrismaClient } from '@prisma/client';

type OutboxClient = PrismaClient | Prisma.TransactionClient;

export const EMAIL_MAX_ATTEMPTS = 3;

/** Longer than any one send can take, so only a crashed sender loses its lease. */
const LEASE_MINUTES = 2;

/**
 * The provider forgets an idempotency key after 24 hours, so a retry later than
 * that could send a second copy.
 */
const RETRY_CUTOFF_HOURS = 23;

export type ClaimedEmailLog = {
  id: string;
  toAddress: string;
  templateId: string;
  subject: string;
  targetId: string | null;
  sendNumber: number;
  /** Includes the attempt this claim is for. */
  attempts: number;
};

// Prisma's columns are UTC without a zone, and `now()` follows the session's zone.
const NOW = Prisma.sql`timezone('utc', now())`;

const DUE = Prisma.sql`(
  ("status" = 'QUEUED' AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${NOW}))
  OR ("status" = 'SENDING' AND "leaseUntil" < ${NOW})
)`;

const RETRIES_LEFT = Prisma.sql`(
  "attempts" < ${EMAIL_MAX_ATTEMPTS}
  AND ("firstAttemptAt" IS NULL
    OR "firstAttemptAt" > ${NOW} - make_interval(hours => ${RETRY_CUTOFF_HOURS}::int))
)`;

/**
 * Leases the oldest email that is due, or the one with `id` if it is due, and
 * counts the attempt. Two callers never get the same lease. Commit before sending:
 * the provider must not be called while a transaction is open.
 *
 * With an `id` it waits for a locked row and checks it again. Skipping it would
 * lose the email to anyone who locks the row for a moment, such as a refused resend.
 */
export async function claimEmailLog(
  client: OutboxClient,
  { id }: { id?: string } = {}
): Promise<ClaimedEmailLog | null> {
  const rows = await client.$queryRaw<ClaimedEmailLog[]>`
    WITH due AS MATERIALIZED (
      SELECT "id" FROM "EmailLog"
      WHERE ${DUE} AND ${RETRIES_LEFT}
        ${id === undefined ? Prisma.empty : Prisma.sql`AND "id" = ${id}`}
      ORDER BY "createdAt"
      LIMIT 1
      FOR UPDATE ${id === undefined ? Prisma.sql`SKIP LOCKED` : Prisma.empty}
    )
    UPDATE "EmailLog" AS log
    SET "status" = 'SENDING',
        "attempts" = log."attempts" + 1,
        "firstAttemptAt" = COALESCE(log."firstAttemptAt", ${NOW}),
        "nextAttemptAt" = NULL,
        "leaseUntil" = ${NOW} + make_interval(mins => ${LEASE_MINUTES}::int),
        "updatedAt" = ${NOW}
    FROM due
    WHERE log."id" = due."id"
    RETURNING log."id", log."toAddress", log."templateId", log."subject",
      log."targetId", log."sendNumber", log."attempts"`;
  return rows[0] ?? null;
}

/** Fails the emails that are due but may not be tried again. Returns how many. */
export async function failSpentEmailLogs(
  client: OutboxClient
): Promise<number> {
  return client.$executeRaw`
    UPDATE "EmailLog"
    SET "status" = 'FAILED',
        "leaseUntil" = NULL,
        "nextAttemptAt" = NULL,
        "errorMessage" = CASE
          WHEN "status" = 'SENDING'
            THEN 'The sender stopped before it had an answer, so the email may have been sent'
          ELSE COALESCE("errorMessage", 'The email waited too long to be tried again')
        END,
        "updatedAt" = ${NOW}
    WHERE ${DUE} AND NOT ${RETRIES_LEFT}`;
}
