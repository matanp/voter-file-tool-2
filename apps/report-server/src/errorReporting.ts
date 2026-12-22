/**
 * Sends the report server's failures to Sentry, without voter data.
 *
 * Errors here can quote voters: Prisma prints query arguments, JSON and CSV parsers print the
 * text they choked on. So `scrubEvent` builds each event again from a short list of fields
 * instead of deleting known-bad ones, and error messages are cut before the first quoted value.
 * The full error is still in the PM2 logs on the box.
 */
import * as Sentry from '@sentry/node';
import type { ErrorEvent, StackFrame } from '@sentry/node';
import { types } from 'node:util';

const FLUSH_TIMEOUT_MS = 2000;
const MAX_MESSAGE_LENGTH = 200;
const SCAN_MONITOR_SLUG = 'boe-eligibility-scan';

type FailureKind = 'job' | 'callback' | 'start_job' | 'uncaught';

type JobRef = { type?: string; jobId?: string; sourceReportId?: string };

/** The tags an event may carry, and what each value has to look like. */
const TAG_PATTERNS: Record<string, RegExp> = {
  failure: /^[a-z_]{1,20}$/,
  job_type: /^[a-zA-Z]{1,40}$/,
  report_id: /^c[a-z0-9]{20,39}$/i,
  source_report_id: /^c[a-z0-9]{20,39}$/i,
  error_code: /^[A-Z][A-Z0-9_]{1,39}$/,
};

/** Starts Sentry. Without a DSN it does nothing and returns false. */
export function initErrorReporting(dsn: string | undefined): boolean {
  if (!dsn) return false;
  Sentry.init({
    dsn,
    environment:
      process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    // The default integrations record requests, console output and local variables, and patch
    // http and fetch. This server wants none of that, only the errors it reports itself.
    defaultIntegrations: false,
    integrations: [Sentry.linkedErrorsIntegration()],
    // Tracing stays off: the box has 1 GB of memory.
    skipOpenTelemetrySetup: true,
    autoSessionTracking: false,
    sendClientReports: false,
    maxBreadcrumbs: 0,
    stackParser: parseStackFramesOnly,
    beforeSend: (event) => {
      // If beforeSend throws, Sentry reports that error without calling beforeSend on it.
      try {
        return scrubEvent(event);
      } catch {
        return null;
      }
    },
  });
  return true;
}

/** Reports one failure. Never throws, so it's safe in the error paths that call it. */
export function captureFailure(
  error: unknown,
  options: {
    failure: FailureKind;
    job?: JobRef;
    level?: Sentry.SeverityLevel;
  }
): void {
  try {
    const { failure, job, level = 'error' } = options;
    const isScan = job?.type === 'boeEligibilityFlagging';
    Sentry.captureException(
      isError(error) ? error : new Error('A non-Error value was thrown'),
      {
        mechanism:
          failure === 'uncaught'
            ? { type: 'uncaught', handled: false }
            : undefined,
        captureContext: {
          level,
          tags: {
            failure,
            job_type: job?.type,
            // A scan has no Report row, so its job id would lead nowhere.
            report_id: isScan ? undefined : job?.jobId,
            source_report_id: job?.sourceReportId,
            error_code: errorCode(error),
          },
        },
      }
    );
  } catch (captureError) {
    console.error('Could not report an error to Sentry:', captureError);
  }
}

/**
 * Describes a /start-job body that failed validation by field path and Zod issue code. Zod's own
 * messages can repeat the values. Every path is made of schema field names except under
 * `columnHeaders`, whose keys come from the request, so paths stop there.
 */
export function invalidStartJobBody(
  body: unknown,
  issues: { path: (string | number)[]; code: string }[]
): { error: Error; job: JobRef } {
  const fields = issues
    .map(({ path, code }) => {
      const freeFormAt = path.indexOf('columnHeaders');
      const known = freeFormAt === -1 ? path : path.slice(0, freeFormAt + 1);
      return `${known.join('.') || 'body'} (${code})`;
    })
    .join(', ');
  const { type, jobId } = (body ?? {}) as Record<string, unknown>;
  const typeIsKnown = !issues.some(
    ({ path, code }) =>
      path.length === 0 || code === 'invalid_union_discriminator'
  );
  return {
    error: new Error(`Invalid /start-job body: ${fields}`),
    job: {
      type: typeIsKnown && typeof type === 'string' ? type : undefined,
      jobId: typeof jobId === 'string' ? jobId : undefined,
    },
  };
}

/**
 * Tells Sentry's cron monitor that a scheduled scan started, and returns the call that says how
 * it ended. Sentry raises an alert when the next start is late, or a scan never finishes.
 */
export function startScanCheckIn(
  intervalHours: number
): (status: 'ok' | 'error') => void {
  const checkInId = Sentry.captureCheckIn(
    { monitorSlug: SCAN_MONITOR_SLUG, status: 'in_progress' },
    {
      schedule: { type: 'interval', value: intervalHours, unit: 'hour' },
      // Minutes. A restart begins the interval again after a 10-minute delay, and the scan may
      // wait in the queue behind a long import.
      checkinMargin: 60,
      maxRuntime: 60,
    }
  );
  return (status) => {
    Sentry.captureCheckIn({ checkInId, monitorSlug: SCAN_MONITOR_SLUG, status });
  };
}

/**
 * Sends an uncaught exception or unhandled rejection, then exits so PM2 restarts the server.
 * Rejections need their own listener: Node raises them as uncaught exceptions only when nothing
 * listens for them, and PM2 does.
 */
export function exitOnUncaughtException(): void {
  let exiting = false;
  const onCrash = (error: unknown) => {
    console.error('Uncaught exception:', error);
    if (exiting) return;
    exiting = true;
    captureFailure(error, { failure: 'uncaught', level: 'fatal' });
    const exit = () => process.exit(1);
    Sentry.close(FLUSH_TIMEOUT_MS).then(exit, exit);
  };
  process.on('uncaughtException', onCrash);
  process.on('unhandledRejection', onCrash);
}

/** Builds the event again from the fields that can't hold voter data. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const tags: Record<string, string> = {};
  for (const [name, pattern] of Object.entries(TAG_PATTERNS)) {
    const value = event.tags?.[name];
    if (typeof value === 'string' && pattern.test(value)) tags[name] = value;
  }
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    environment: event.environment,
    release: event.release,
    tags,
    exception: {
      values: event.exception?.values?.map((exception) => ({
        type: /^[\w$]{1,60}$/.test(exception.type ?? '')
          ? exception.type
          : 'Error',
        value: scrubMessage(exception.value ?? ''),
        mechanism: exception.mechanism && {
          type: exception.mechanism.type,
          handled: exception.mechanism.handled,
          exception_id: exception.mechanism.exception_id,
          parent_id: exception.mechanism.parent_id,
        },
        stacktrace: {
          frames: exception.stacktrace?.frames?.map(scrubFrame),
        },
      })),
    },
  };
}

function scrubFrame(frame: StackFrame): StackFrame {
  return {
    filename: frame.filename,
    function: frame.function,
    module: frame.module,
    lineno: frame.lineno,
    colno: frame.colno,
    in_app: frame.in_app,
  };
}

/**
 * The part of an error message that is safe to send: its first line, up to the first quoted
 * value, without URLs, email addresses or long numbers. A Prisma message becomes the name of the
 * call that failed, since the rest of it prints the query.
 */
export function scrubMessage(message: string): string {
  const prismaCall = /Invalid\s+`([\w$.]+)\(\)`\s+invocation/.exec(message);
  if (prismaCall) {
    // The one Prisma failure worth naming here: it arrives without an error code.
    const reason = message.includes("Can't reach database server")
      ? ": can't reach the database server"
      : '';
    return `Invalid ${prismaCall[1]}() invocation${reason}`;
  }

  const firstLine = message.trim().split(/[\r\n]/, 1)[0] ?? '';
  // An apostrophe inside a word ("can't") doesn't open a quote.
  const beforeQuote = firstLine.split(/["“”‘`]|(?<!\w)'/, 1)[0] ?? '';
  const safe = beforeQuote
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]')
    .replace(/\S+@\S+/g, '[email]')
    // Voter ids, phone numbers and dates.
    .replace(/\d[\d\-/.() ]{3,}\d/g, '[number]')
    .slice(0, MAX_MESSAGE_LENGTH)
    .trim();
  return safe || '(message withheld)';
}

/**
 * Sentry's parser finds "at …" anywhere in a line, so a message such as `… at line 1, value is
 * "Smith"` becomes a stack frame. Blank out every line that isn't a real frame first.
 */
const parseStackFramesOnly: typeof Sentry.defaultStackParser = (
  stack,
  ...rest
) =>
  Sentry.defaultStackParser(
    stack
      .split('\n')
      .map((line) =>
        /^ {4}at (?:async )?(?:[^"'`]+ \()?(?:\/|file:|node:)[^"'`]*:\d+:\d+\)?$/.test(line)
          ? line
          : ''
      )
      .join('\n'),
    ...rest
  );

function isError(value: unknown): value is Error {
  return value instanceof Error || types.isNativeError(value);
}

/** The first `code` (Prisma's P2002, Node's ECONNREFUSED) on the error or its causes. */
function errorCode(error: unknown): string | undefined {
  let current = error;
  for (let depth = 0; depth < 5 && isError(current); depth++) {
    const { code } = current as { code?: unknown };
    if (typeof code === 'string') return code;
    current = current.cause;
  }
  return undefined;
}
