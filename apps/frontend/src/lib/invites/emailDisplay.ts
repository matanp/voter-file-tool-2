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
        label: "Email not sent yet",
        tone: "warning",
        detail:
          "It's tried again when this list is opened, and once a day. You can also copy the invite link and send it yourself.",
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
        label: "Not emailed",
        tone: "neutral",
        detail: errorMessage?.startsWith("SUPPRESSED")
          ? `An earlier email to this address bounced or was reported as spam. ${SHARE_THE_LINK}`
          : SHARE_THE_LINK,
      };
  }
}

/** The toast after an invite is created. */
export function inviteCreatedToast(status: EmailStatus): {
  title: string;
  description?: string;
} {
  if (status === "SENT") return { title: "Invite created and emailed" };
  return {
    title:
      status === "SKIPPED"
        ? "Invite created, not emailed"
        : "Invite created, but the email wasn't sent",
    description: "Its entry in the list has the link to copy.",
  };
}
