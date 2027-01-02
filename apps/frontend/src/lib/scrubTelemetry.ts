import type {
  Breadcrumb,
  Event,
  EventHint,
  Exception,
  StackFrame,
} from "@sentry/nextjs";
import { scrubMessage } from "@voter-file-tool/shared-validators/scrubMessage";

const INVITE_TOKEN_PLACEHOLDER = ":token";

// An invite link's token segment, with the slashes plain or percent-encoded
// (as in `?callbackUrl=%2Fauth%2Finvite%2F…`). The length floor keeps route
// patterns (`[token]`) and sibling routes (`/invite/pending`) readable.
const INVITE_PATH =
  /(auth(?:\/|%(?:25)*2F)invite(?:\/|%(?:25)*2F))[A-Za-z0-9_-]{16,}/gi;

// A token outside its link: Next's router-state header and Vercel's route
// params carry the bare value. Tokens are 32 random bytes in hex. No word
// boundary, because the `22` or `2F` of an encoded character can sit right
// before one.
const BARE_TOKEN = /[0-9a-f]{64,}/gi;

function scrubString(text: string): string {
  return text
    .replace(INVITE_PATH, `$1${INVITE_TOKEN_PLACEHOLDER}`)
    .replace(BARE_TOKEN, INVITE_TOKEN_PLACEHOLDER);
}

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function scrubValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (typeof value === "string") return scrubString(value);
  if (typeof value !== "object" || value === null) return value;
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    for (const item of value) copy.push(scrubValue(item, seen));
    return copy;
  }
  if (!isPlainObject(value)) return value;
  const copy: Record<string, unknown> = {};
  seen.set(value, copy);
  for (const [key, item] of Object.entries(value)) {
    // Keys too: PostHog heatmaps are keyed by page URL.
    copy[scrubString(key)] = scrubValue(item, seen);
  }
  return copy;
}

/**
 * A copy of `value` with every invite token replaced by `:token`. The token is
 * the whole credential, so it must not reach PostHog or Sentry. Class
 * instances (a Date, say) are passed through unscrubbed.
 */
export function scrubInviteTokens<T>(value: T): T {
  return scrubValue(value, new WeakMap()) as T;
}

// Besides `cookie` and `authorization`, Vercel adds credentials of its own:
// `x-vercel-oidc-token`, `x-vercel-proxy-signature`, `x-vercel-sc-headers`, and
// a signature inside `forwarded`.
const CREDENTIAL_HEADER =
  /cookie|auth|token|secret|signature|api-?key|sc-headers|^forwarded$/i;

// Sentry's parsers also take lines of the error message for stack frames:
// `c/o Jane Smith:12` gives the file `/o Jane Smith`. So a path or URL must name a
// script, without spaces or any query but a deployment ID. That drops the frames of a
// page's inline scripts, because the browser SDK rewrites every site's address to
// `app://`: a URL in a message looks the same as one of our pages.
const CODE_FILE =
  /^(?:(?:\/|[A-Z]:[\\/]|(?:[a-z-]+:)+\/\/)[^\s"'`?]*\.[cm]?[jt]sx?(?:\?dpl=\w+)?|node:[\w/-]+|<anonymous>|\[native code\]|native|index \d+)$/;
const CODE_FUNCTION =
  /^(?:(?:async|new|get|set|static) )*[^\s"'`,]+(?: \[as [^\s"'`,]+\])?$/;

function scrubFrames(frames: StackFrame[]): StackFrame[] {
  return frames
    .filter(({ filename }) => !filename || CODE_FILE.test(filename))
    .map(({ vars: _vars, ...frame }) =>
      frame.function && !CODE_FUNCTION.test(frame.function)
        ? { ...frame, function: "?" }
        : frame,
    );
}

function scrubException(exception: Exception): Exception {
  const { type, value, stacktrace } = exception;
  return {
    ...exception,
    ...(type && { type: /^[\w$.]{1,60}$/.test(type) ? type : "Error" }),
    ...(value && {
      // The SDK's own wording for a rejection with a string or number.
      value: scrubMessage(value.replace(/( captured with value:).*/s, "$1")),
    }),
    ...(stacktrace && {
      stacktrace: {
        ...stacktrace,
        frames: stacktrace.frames && scrubFrames(stacktrace.frames),
      },
    }),
  };
}

/**
 * A console breadcrumb with its message cleaned like an error's, and without
 * the logged arguments, which can be whole errors or records. Other
 * breadcrumbs are returned as they are.
 */
export function scrubConsoleBreadcrumb<B extends Breadcrumb>(breadcrumb: B): B {
  if (breadcrumb.category !== "console") return breadcrumb;
  const { arguments: _arguments, ...data } = breadcrumb.data ?? {};
  return {
    ...breadcrumb,
    data,
    ...(breadcrumb.message && {
      // An uploaded file keeps its name, which can be a person's, in its key,
      // where the extension has lost its dot (`csv-uploads/17-jane-smithcsv`).
      // Another path at the very end may have been cut before its extension; a
      // route label there ends in `]`. Cleaned first, or a URL would lose its
      // scheme and keep its query.
      message: scrubMessage(breadcrumb.message).replace(
        /[\w-]*uploads\/[^\s:]+|\S*\/\S*(?:\.\w{2,5}\b|[^\]\s]$)/g,
        "[file]",
      ),
    }),
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * The first `code` (Prisma's P2002, Node's ECONNREFUSED) on the error or its
 * causes. Prisma calls it `errorCode` when it can't connect.
 */
function errorCode(error: unknown): string | undefined {
  let current = error;
  for (let depth = 0; depth < 5 && isObject(current); depth++) {
    const { code, errorCode, cause } = current;
    for (const candidate of [code, errorCode]) {
      if (
        typeof candidate === "string" &&
        /^[A-Z][A-Z0-9_]{1,39}$/.test(candidate)
      ) {
        return candidate;
      }
    }
    current = cause;
  }
  return undefined;
}

/**
 * Removes from a Sentry event of any type: cookies, credential headers, the
 * request body, invite tokens, and the values that error messages and console
 * output quote. Click breadcrumbs keep the labels of what was clicked. Tags an error with
 * its code, which the cleaned message no longer shows. Returns null, which
 * drops the event, if that fails: Sentry would otherwise report the failure
 * with the request attached.
 */
export function scrubSentryEvent<E extends Event>(
  event: E,
  hint?: EventHint,
): E | null {
  try {
    // The SDK's own working data holds live class instances and isn't sent,
    // except the sampling context, which becomes the envelope header.
    const { sdkProcessingMetadata, ...sent } = event;
    const scrubbed = scrubInviteTokens(sent) as E;
    if (scrubbed.request) {
      delete scrubbed.request.cookies;
      delete scrubbed.request.data;
      scrubbed.request.headers = Object.fromEntries(
        Object.entries(scrubbed.request.headers ?? {}).filter(
          ([name]) => !CREDENTIAL_HEADER.test(name),
        ),
      );
    }
    if (scrubbed.message) scrubbed.message = scrubMessage(scrubbed.message);
    if (scrubbed.logentry) {
      scrubbed.logentry = {
        message: scrubMessage(scrubbed.logentry.message ?? ""),
      };
    }
    if (scrubbed.exception?.values) {
      scrubbed.exception.values = scrubbed.exception.values.map(scrubException);
    }
    if (scrubbed.breadcrumbs) {
      scrubbed.breadcrumbs = scrubbed.breadcrumbs.map(scrubConsoleBreadcrumb);
    }
    if (scrubbed.extra) {
      // The browser SDK adds these: a thrown object, and the arguments of the
      // callback that threw.
      delete scrubbed.extra.__serialized__;
      delete scrubbed.extra.arguments;
    }
    const code = errorCode(hint?.originalException);
    if (code) scrubbed.tags = { error_code: code, ...scrubbed.tags };
    if (sdkProcessingMetadata) {
      scrubbed.sdkProcessingMetadata = {
        ...sdkProcessingMetadata,
        dynamicSamplingContext: scrubInviteTokens(
          sdkProcessingMetadata.dynamicSamplingContext,
        ),
      };
    }
    return scrubbed;
  } catch {
    return null;
  }
}

/** `Sentry.init` options that every runtime's config spreads in. */
export const sentryScrubOptions = {
  beforeSend: scrubSentryEvent,
  beforeSendTransaction: scrubSentryEvent,
  // Web-vital spans are sent on their own, outside any transaction.
  beforeSendSpan: scrubInviteTokens,
};
