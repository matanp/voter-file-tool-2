import type { EmailStatus } from "@prisma/client";
import type { StatusTone } from "~/components/ui/status-badge";
import type { EmailState } from "~/lib/mailer/emailStates";

type EmailDisplay = { label: string; tone: StatusTone; detail?: string };

const SHARE_THE_LINK = "Copy the invite link and send it yourself.";

/** How the invite list shows where an invite's email stands. */
export function inviteEmailDisplay({
  status,
  errorMessage,
}: EmailState): EmailDisplay {
  switch (status) {
    case "QUEUED":
      return {
        label: "Email may not have gone out yet",
        tone: "warning",
        detail:
          "It's tried again after about a minute, and then about once an hour. You can also copy the invite link and send it yourself.",
      };
    case "SENDING":
      return { label: "Sending email", tone: "info" };
    case "SENT":
      return { label: "Email sent", tone: "success" };
    case "DELIVERED":
      return { label: "Email delivered", tone: "success" };
    case "FAILED":
      return {
        label: "Email failed",
        tone: "danger",
        detail: `${errorMessage ? `${errorMessage.replace(/\.$/, "")}. ` : ""}Resend it, or copy the invite link and send it yourself.`,
      };
    case "BOUNCED":
      return {
        label: "Email bounced",
        tone: "danger",
        detail:
          "The address didn't accept it. Check the address, and create a new invite if it's wrong.",
      };
    case "COMPLAINED":
      return {
        label: "Email reported as spam",
        tone: "danger",
        detail: SHARE_THE_LINK,
      };
    case "SKIPPED":
      return {
        label: errorMessage?.startsWith("UNCONFIRMED")
          ? "Email may have been sent"
          : "Not emailed",
        tone: "neutral",
        detail: errorMessage?.includes("SUPPRESSED")
          ? `An earlier email to this address bounced or was reported as spam. ${SHARE_THE_LINK}`
          : SHARE_THE_LINK,
      };
  }
}

/** Someone else's request can be sending the same email, so SENDING isn't a failure. */
const IN_PROGRESS = "Reload the page to see when it's sent.";

/** The toast after an email is resent. */
export function emailResentToast(state: EmailState): {
  title: string;
  description?: string;
  variant: "success" | "default" | "destructive";
} {
  if (state.status === "SENT" || state.status === "DELIVERED") {
    return { title: "Email sent", variant: "success" };
  }
  if (state.status === "SENDING") {
    return {
      title: "The email is being sent",
      description: IN_PROGRESS,
      variant: "default",
    };
  }
  if (state.status === "QUEUED") {
    return {
      title: "The email may not have gone out yet",
      description: inviteEmailDisplay(state).detail,
      variant: "default",
    };
  }
  return {
    title: "The email wasn't sent",
    description: inviteEmailDisplay(state).detail,
    variant: "destructive",
  };
}

/** The toast after an invite is created. */
export function inviteCreatedToast(status: EmailStatus): {
  title: string;
  description?: string;
} {
  if (status === "SENT" || status === "DELIVERED")
    return { title: "Invite created and emailed" };
  if (status === "SENDING") {
    return {
      title: "Invite created. Its email is being sent",
      description: IN_PROGRESS,
    };
  }
  const titles: Partial<Record<EmailStatus, string>> = {
    SKIPPED: "Invite created, not emailed",
    QUEUED: "Invite created. Its email may not have gone out yet",
  };
  return {
    title: titles[status] ?? "Invite created, but the email wasn't sent",
    description: "Its entry in the list has the link to copy.",
  };
}
