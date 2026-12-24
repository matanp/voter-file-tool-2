import type { Event } from "@sentry/nextjs";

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

/**
 * Removes cookies, credential headers, the request body and invite tokens from
 * a Sentry event of any type. Returns null, which drops the event, if that
 * fails: Sentry would otherwise report the failure with the request attached.
 */
export function scrubSentryEvent<E extends Event>(event: E): E | null {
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
