// Imported first by index.ts: Sentry has to start before the code whose failures it reports, and
// it needs SENTRY_DSN from .env.
import { config } from 'dotenv';
import { expand } from 'dotenv-expand';
import { exitOnUncaughtException, initErrorReporting } from './errorReporting';

expand(config());

if (initErrorReporting(process.env.SENTRY_DSN)) {
  exitOnUncaughtException();
}
