// This file configures the initialization of Sentry for edge features (middleware, edge routes, and so on).
// The config you add here will be used whenever one of the edge features is loaded.
// Note that this config is unrelated to the Vercel Edge Runtime and is also required when running locally.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";
import { sentryScrubOptions } from "~/lib/scrubTelemetry";

// Off unless NEXT_PUBLIC_SENTRY_DSN is set (Vercel production and preview set
// it), so local, test and offline runs don't report to the production project.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  ...sentryScrubOptions,

  // By default the SDK attaches cookies and the body of every request, traced
  // ones included, whatever `sendDefaultPii` says.
  integrations: [
    Sentry.requestDataIntegration({ include: { cookies: false, data: false } }),
  ],

  // The middleware runs only on telemetry requests. Tracing it would send a
  // trace for every batch of telemetry.
  ignoreTransactions: [/^middleware /],

  // Define how likely traces are sampled. Adjust this value in production, or use tracesSampler for greater control.
  tracesSampleRate: 1,

  // Setting this option to true will print useful information to the console while you're setting up Sentry.
  debug: false,
});
