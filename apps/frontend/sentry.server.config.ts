// This file configures the initialization of Sentry on the server.
// The config you add here will be used whenever the server handles a request.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";
import { sentryScrubOptions } from "~/lib/scrubTelemetry";
import { keepTraceIdOutOfSql, shortenQuerySpan } from "~/lib/prismaSpans";

// Off unless NEXT_PUBLIC_SENTRY_DSN is set (Vercel production and preview set
// it), so local, test and offline runs don't report to the production project.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  ...sentryScrubOptions,
  beforeSendSpan: (span) =>
    sentryScrubOptions.beforeSendSpan(shortenQuerySpan(span)),

  // By default the SDK attaches cookies and the body of every request, traced
  // ones included, whatever `sendDefaultPii` says.
  integrations: [
    Sentry.requestDataIntegration({ include: { cookies: false, data: false } }),
    // Query spans carry the SQL with $1 placeholders, never the values. A value
    // written into the SQL itself ($queryRawUnsafe, Prisma.raw) would be sent.
    Sentry.prismaIntegration(),
  ],

  // Define how likely traces are sampled. Adjust this value in production, or use tracesSampler for greater control.
  tracesSampleRate: 1,

  // Setting this option to true will print useful information to the console while you're setting up Sentry.
  debug: false,
});

keepTraceIdOutOfSql();
