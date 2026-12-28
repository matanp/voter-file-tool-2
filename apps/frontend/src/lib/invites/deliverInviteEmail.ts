import { EmailStatus } from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";
import { mailer } from "~/lib/appMailer";
import { FIRST_RETRY_DELAY_MS } from "~/lib/mailer/createMailer";
import type { EmailState } from "~/lib/mailer/emailStates";

/** The extra seconds cover a database clock that runs behind this one. */
const RETRY_WAIT_MS = FIRST_RETRY_DELAY_MS + 5000;

/**
 * Sends a queued invite email, and tries once more about a minute after the reply if
 * it is still queued. The route's `maxDuration` has to cover both tries and the wait.
 * If the function stops before then, the hourly run sends the email.
 */
export async function deliverInviteEmail(
  emailLogId: string,
): Promise<EmailState> {
  const state = await tryToDeliver(emailLogId);
  if (state.status === EmailStatus.QUEUED) {
    after(async () => {
      await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS));
      await tryToDeliver(emailLogId);
    });
  }
  return state;
}

/**
 * The queued row is saved by now and is tried again later, so nothing that goes
 * wrong here may fail the request.
 */
async function tryToDeliver(emailLogId: string): Promise<EmailState> {
  try {
    return await mailer.deliver(emailLogId);
  } catch (error) {
    console.error("Couldn't send an invite email, or save the result:", error);
    Sentry.captureException(error, { tags: { email: "invite" } });
    return { status: EmailStatus.QUEUED, errorMessage: null };
  }
}
