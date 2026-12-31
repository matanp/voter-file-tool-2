import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";
import { isTimeZone } from "./lib/isTimeZone.js";

export const env = createEnv({
  /**
   * Specify your server-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars.
   */
  server: {
    NODE_ENV: z.enum(["development", "test", "production"]),
    // DATABASE_URL: z.string(),
    AUTH_SECRET: z.string(),
    AUTH_GOOGLE_ID: z.string(),
    AUTH_GOOGLE_SECRET: z.string(),
    // Email. Optional, so a missing one stops emails and not the whole app.
    APP_URL: z
      .string()
      .url()
      .regex(/^https?:\/\//, "Must start with https:// or http://")
      .optional(),
    // Not checked here: a bad value stops emails (lib/mailer/allowedRecipients.ts), not the build.
    EMAIL_ALLOWED_TO: z.string().optional(),
    RESEND_API_KEY: z.string().optional(),
    CRON_SECRET: z.string().optional(),
    EMAIL_FROM: z.string().optional(),
    EMAIL_REPLY_TO: z.string().optional(),
  },

  /**
   * Specify your client-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars. To expose them to the client, prefix them with
   * `NEXT_PUBLIC_`.
   */
  client: {
    // The App Time Zone (src/lib/appTimeZone.ts); unset means America/New_York.
    NEXT_PUBLIC_APP_TIME_ZONE: z
      .string()
      .optional()
      .refine((zone) => zone === undefined || isTimeZone(zone), {
        message: "Must be an IANA time zone, e.g. America/New_York",
      }),
    // Folder of the street map's files, e.g. /streets (scripts/streets.md). Unset, there is no street map.
    NEXT_PUBLIC_STREETS_URL: z.string().optional(),
  },

  /**
   * You can't destruct `process.env` as a regular object in the Next.js edge runtimes (e.g.
   * middlewares) or client-side so we need to destruct manually.
   */
  runtimeEnv: {
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_APP_TIME_ZONE: process.env.NEXT_PUBLIC_APP_TIME_ZONE,
    NEXT_PUBLIC_STREETS_URL: process.env.NEXT_PUBLIC_STREETS_URL,
    // DATABASE_URL: process.env.DATABASE_URL,
    AUTH_SECRET: process.env.AUTH_SECRET,
    AUTH_GOOGLE_ID: process.env.AUTH_GOOGLE_ID,
    AUTH_GOOGLE_SECRET: process.env.AUTH_GOOGLE_SECRET,
    APP_URL: process.env.APP_URL,
    EMAIL_ALLOWED_TO: process.env.EMAIL_ALLOWED_TO,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    CRON_SECRET: process.env.CRON_SECRET,
    EMAIL_FROM: process.env.EMAIL_FROM,
    EMAIL_REPLY_TO: process.env.EMAIL_REPLY_TO,
  },
  /**
   * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially
   * useful for Docker builds.
   */
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
  /**
   * Makes it so that empty strings are treated as undefined. `SOME_VAR: z.string()` and
   * `SOME_VAR=''` will throw an error.
   */
  emptyStringAsUndefined: true,
});
