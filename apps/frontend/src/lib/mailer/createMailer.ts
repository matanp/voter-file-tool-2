// This folder must stay movable to the report server: no `next/*` imports, no `~/`
// paths, and no `process.env`. Callers pass the config in.
import { EmailStatus, type Prisma, type PrismaClient } from "@prisma/client";
import {
  claimEmailLog,
  EMAIL_MAX_ATTEMPTS,
  failSpentEmailLogs,
  type ClaimedEmailLog,
} from "@voter-file-tool/shared-prisma";
import { canonicalEmailSchema } from "@voter-file-tool/shared-validators";
import { Resend } from "resend";
import { scrubInviteTokens } from "../scrubTelemetry";
import { mayEmail, parseAllowedTo } from "./allowedRecipients";
import { bouncedOrComplainedGuard, type SendGuard } from "./guards";
import type { EmailState } from "./emailStates";
import {
  isTemplateId,
  templates,
  type SubjectPropsOf,
  type TemplateId,
} from "./templates";

export const DEFAULT_FROM =
  "Open Source Politics <no-reply@notifications.opensourcepolitics.online>";

const SEND_TIMEOUT_MS = 15_000;
/** Time one email needs, with its database calls. A sweep starts none with less left. */
const TIME_PER_EMAIL_MS = 20_000;
export const FIRST_RETRY_DELAY_MS = 60_000;
/**
 * Longer than a sweep runs, so that one sweep can't use up an email's attempts
 * during a single outage.
 */
const LATER_RETRY_DELAY_MS = 5 * 60_000;
const MAX_SUBJECT_LENGTH = 200;

type SendEmail = Resend["emails"]["send"];
type SendError = { name: string; statusCode: number | null; message: string };

export type MailerConfig = {
  prisma: PrismaClient;
  /** False everywhere but production: emails are then logged as SKIPPED. */
  enabled: boolean;
  /**
   * Who may be emailed: addresses separated by commas, or `*` for everyone. Nobody
   * when it is missing or invalid. No guard can override it.
   */
  allowedTo?: string;
  apiKey?: string;
  /** Where links in emails point. */
  appUrl?: string;
  timeZone: string;
  /** `Name <address>`, on a domain the provider has verified. */
  from?: string;
  replyTo?: string;
  guards?: SendGuard[];
  /** For tests. */
  sendEmail?: SendEmail;
};

type Outcome =
  | { kind: "sent"; providerMessageId: string }
  | { kind: "skipped"; reason: string }
  | { kind: "failed"; message: string; retry: boolean };

/**
 * A timeout and a dropped connection have no status code, and neither does an error
 * that isn't in Resend's format, whatever the SDK's types say. The email may have
 * gone out, so the retry has to use the same idempotency key.
 */
const hasNoStatus = (statusCode: SendError["statusCode"] | undefined) =>
  statusCode === null || statusCode === undefined;

function isRetryable({ name, statusCode }: SendError): boolean {
  return (
    hasNoStatus(statusCode) ||
    Number(statusCode) >= 500 ||
    name === "rate_limit_exceeded" ||
    name === "concurrent_idempotent_requests"
  );
}

const NO_ANSWER =
  "The email service didn't answer, so the email may have been sent";

const describeError = ({ name, statusCode, message }: SendError) =>
  hasNoStatus(statusCode) ? NO_ANSWER : `${name} (${statusCode}): ${message}`;

export type Mailer = ReturnType<typeof createMailer>;

export function createMailer({
  prisma,
  enabled,
  allowedTo,
  apiKey,
  appUrl,
  timeZone,
  from,
  replyTo,
  guards = [bouncedOrComplainedGuard],
  sendEmail,
}: MailerConfig) {
  const allowed = parseAllowedTo(allowedTo);

  async function send(row: ClaimedEmailLog): Promise<Outcome> {
    if (!enabled) return { kind: "skipped", reason: "DISABLED" };
    if (!mayEmail(allowed, row.toAddress)) {
      return { kind: "skipped", reason: "NOT_ALLOWED" };
    }

    const missing = [
      !apiKey && !sendEmail && "RESEND_API_KEY",
      !appUrl && "APP_URL",
    ].filter(Boolean);
    if (missing.length > 0 || !appUrl) {
      const message = `Email isn't set up: ${missing.join(" and ")} missing`;
      console.error(message);
      return { kind: "failed", message, retry: false };
    }

    if (!isTemplateId(row.templateId) || row.targetId === null) {
      return { kind: "failed", message: "Unknown kind of email", retry: false };
    }
    for (const guard of guards) {
      const verdict = await guard({
        to: row.toAddress,
        template: row.templateId,
        targetId: row.targetId,
        prisma,
      });
      if (verdict === "allow") break;
      if (verdict) {
        return { kind: "skipped", reason: `SUPPRESSED: ${verdict.reason}` };
      }
    }

    const content = await templates[row.templateId].content(
      { prisma, appUrl, timeZone },
      row.targetId,
    );
    if (!content) return { kind: "skipped", reason: "TARGET_CLOSED" };

    const emailSender: SendEmail =
      sendEmail ??
      ((payload, options) => new Resend(apiKey).emails.send(payload, options));
    const { data, error } = await emailSender(
      {
        from: from ? from : DEFAULT_FROM,
        ...(replyTo ? { replyTo } : {}),
        to: row.toAddress,
        subject: row.subject,
        ...content,
      },
      {
        idempotencyKey: `${row.id}:${row.sendNumber}`,
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      },
    );
    if (error) {
      return {
        kind: "failed",
        message: describeError(error),
        retry: isRetryable(error),
      };
    }
    return { kind: "sent", providerMessageId: data.id };
  }

  async function record(row: ClaimedEmailLog, outcome: Outcome) {
    const released = { leaseUntil: null, nextAttemptAt: null };
    if (outcome.kind === "sent") {
      // Accepted is final for this `sendNumber`, even if this attempt's lease has
      // run out and another one has failed since.
      await prisma.emailLog.updateMany({
        where: {
          id: row.id,
          sendNumber: row.sendNumber,
          status: {
            in: [EmailStatus.SENDING, EmailStatus.QUEUED, EmailStatus.FAILED],
          },
        },
        data: {
          ...released,
          status: EmailStatus.SENT,
          providerMessageId: outcome.providerMessageId,
          errorMessage: null,
        },
      });
      return;
    }

    const mayRetry =
      outcome.kind === "failed" &&
      outcome.retry &&
      row.attempts < EMAIL_MAX_ATTEMPTS;
    const data: Prisma.EmailLogUpdateManyMutationInput =
      outcome.kind === "skipped"
        ? {
            ...released,
            status: EmailStatus.SKIPPED,
            errorMessage: skippedReason(row, outcome.reason),
          }
        : {
            ...released,
            status: mayRetry ? EmailStatus.QUEUED : EmailStatus.FAILED,
            ...(mayRetry
              ? {
                  nextAttemptAt: new Date(
                    Date.now() +
                      (row.attempts === 1
                        ? FIRST_RETRY_DELAY_MS
                        : LATER_RETRY_DELAY_MS),
                  ),
                }
              : {}),
            errorMessage: scrubInviteTokens(failedReason(row, outcome.message)),
          };
    // Matching the attempt keeps a slow sender from overwriting whoever took over.
    await prisma.emailLog.updateMany({
      where: {
        id: row.id,
        sendNumber: row.sendNumber,
        attempts: row.attempts,
        status: EmailStatus.SENDING,
      },
      data,
    });
  }

  /**
   * An earlier attempt whose answer was lost may have sent the email, so a retry or
   * a resend that finds it no longer wanted can't say that nothing was sent.
   */
  const skippedReason = (row: ClaimedEmailLog, reason: string) =>
    row.attempts > 1 || row.sendNumber > 1 ? `UNCONFIRMED: ${reason}` : reason;

  /** Warns whoever might resend it that the invitee may get a second copy. */
  const failedReason = (row: ClaimedEmailLog, message: string) =>
    row.attempts > 1 && message !== NO_ANSWER
      ? `${message.replace(/\.$/, "")}. An earlier try may have been sent`
      : message;

  async function sendAndRecord(row: ClaimedEmailLog): Promise<void> {
    let outcome: Outcome;
    try {
      outcome = await send(row);
    } catch (error) {
      // The error can quote the invite link, which holds the token, or the API key.
      const detail =
        error instanceof Error ? (error.stack ?? error.message) : String(error);
      console.error(
        `Email ${row.id}: attempt failed`,
        scrubInviteTokens(apiKey ? detail.replaceAll(apiKey, "[key]") : detail),
      );
      outcome = {
        kind: "failed",
        message: "The email couldn't be prepared or sent",
        retry: true,
      };
    }
    await record(row, outcome);
  }

  /** Sends the email now if it is due, then says where it stands. */
  async function deliver(emailLogId: string): Promise<EmailState> {
    const row = await claimEmailLog(prisma, { id: emailLogId });
    if (row) await sendAndRecord(row);
    return prisma.emailLog.findUniqueOrThrow({
      where: { id: emailLogId },
      select: { status: true, errorMessage: true },
    });
  }

  return {
    sendsToEveryone: enabled && allowed === "everyone",

    /**
     * Queues an email in the caller's transaction, so it commits with the change it
     * is about. Call `deliver` with the returned id after the commit. The props only
     * make the subject and aren't stored: keep secrets out of them.
     */
    async enqueue<T extends TemplateId>(
      tx: Prisma.TransactionClient,
      {
        to,
        template,
        props,
        targetId,
      }: {
        to: string;
        template: T;
        props: SubjectPropsOf<T>;
        targetId: string;
      },
    ): Promise<string> {
      const { subject, targetType } = templates[template];
      const { id } = await tx.emailLog.create({
        data: {
          toAddress: canonicalEmailSchema.parse(to),
          templateId: template,
          // A line break in a subject could add headers to the email.
          subject: subject(props)
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, MAX_SUBJECT_LENGTH),
          targetType,
          targetId,
        },
        select: { id: true },
      });
      return id;
    },

    deliver,

    /**
     * Queues a FAILED email again as a new email, so the provider doesn't drop it as
     * a repeat. Call `deliver` with the returned id. Null if it isn't FAILED, which is
     * also what the second of two quick clicks gets.
     */
    async requeue(
      template: TemplateId,
      targetId: string,
    ): Promise<string | null> {
      const { targetType } = templates[template];
      const log = await prisma.emailLog.findFirst({
        where: { templateId: template, targetType, targetId },
        select: { id: true, sendNumber: true },
      });
      if (!log) return null;
      const { count } = await prisma.emailLog.updateMany({
        where: {
          id: log.id,
          status: EmailStatus.FAILED,
          sendNumber: log.sendNumber,
        },
        data: {
          status: EmailStatus.QUEUED,
          sendNumber: { increment: 1 },
          attempts: 0,
          firstAttemptAt: null,
          nextAttemptAt: null,
          leaseUntil: null,
          providerMessageId: null,
          errorMessage: null,
        },
      });
      return count === 1 ? log.id : null;
    },

    /**
     * Sends every email that is due, one at a time, until `deadline` (epoch ms) is
     * near. Safe to run twice at once. Does nothing outside production: a development
     * server pointed at the production database would otherwise mark real emails
     * SKIPPED.
     */
    async sweep(deadline: number): Promise<{ tried: number }> {
      let tried = 0;
      if (!enabled) return { tried };
      await failSpentEmailLogs(prisma);
      while (Date.now() + TIME_PER_EMAIL_MS <= deadline) {
        const row = await claimEmailLog(prisma);
        if (!row) break;
        tried += 1;
        await sendAndRecord(row);
      }
      return { tried };
    },
  };
}
