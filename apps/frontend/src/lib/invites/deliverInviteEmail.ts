import { EmailStatus } from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import { mailer } from "~/lib/appMailer";
import type { EmailState } from "~/lib/mailer/emailStates";

/**
 * Sends a queued invite email. The queued row is saved by now and is tried again
 * later, so nothing that goes wrong here may fail the request.
 */
export async function deliverInviteEmail(
  emailLogId: string,
): Promise<EmailState> {
  try {
    return await mailer.deliver(emailLogId);
  } catch (error) {
    console.error("Couldn't send an invite email, or save the result:", error);
    Sentry.captureException(error, { tags: { email: "invite" } });
    return { status: EmailStatus.QUEUED, errorMessage: null };
  }
}
