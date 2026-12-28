import { APP_TIME_ZONE } from "~/lib/appTimeZone";
import { createMailer } from "~/lib/mailer/createMailer";
import prisma from "~/lib/prisma";

export const mailer = createMailer({
  prisma,
  // Not NODE_ENV, which is "production" on previews and in local builds too.
  enabled: process.env.VERCEL_ENV === "production",
  allowedTo: process.env.EMAIL_ALLOWED_TO,
  apiKey: process.env.RESEND_API_KEY,
  appUrl: process.env.APP_URL,
  timeZone: APP_TIME_ZONE,
  from: process.env.EMAIL_FROM,
  replyTo: process.env.EMAIL_REPLY_TO,
});
