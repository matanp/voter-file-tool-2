import { createHmac, timingSafeEqual } from 'crypto';

/**
 * POSTs a report-complete callback and logs a non-2xx response, which would otherwise
 * leave the Report row in PROCESSING with no trace (e.g. the frontend rejecting a
 * payload it doesn't know yet). A failed callback is not retried. `onFailure` gets a refusal
 * (as an error with the status only: the response body may echo the payload) or a send error,
 * which is then rethrown.
 */
export async function postReportCallback(
  url: string,
  headers: Record<string, string>,
  body: string,
  onFailure: (error: unknown) => void,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  let res: Awaited<ReturnType<typeof fetch>>;
  try {
    res = await fetchImpl(url, { method: 'POST', headers, body });
  } catch (error) {
    onFailure(error);
    throw error;
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.error(
      `report-complete callback returned ${res.status} ${res.statusText}: ${text.slice(0, 500)}`
    );
    onFailure(new Error(`Report callback refused with HTTP ${res.status}`));
  }
}

/**
 * The header if it is a Sentry trace header, else undefined. The callback sends it back, which puts
 * the frontend's handling of it in the trace that requested the report. It isn't covered by the
 * request's signature.
 */
export function validSentryTrace(header: string | undefined): string | undefined {
  return header && /^[0-9a-f]{32}-[0-9a-f]{16}(-[01])?$/.test(header)
    ? header
    : undefined;
}

/**
 * Creates an HMAC signature for webhook payloads
 * @param payload - The payload to sign (as string or Buffer)
 * @param secret - The webhook secret key
 * @returns The HMAC signature in the format "sha256=<hex>"
 */
export function createWebhookSignature(
  payload: string | Buffer,
  secret: string
): string {
  const hmac = createHmac('sha256', secret);
  if (typeof payload === 'string') {
    hmac.update(payload, 'utf8');
  } else {
    hmac.update(payload);
  }
  const signature = hmac.digest('hex');
  return `sha256=${signature}`;
}

const START_JOB_MAX_AGE_SECONDS = 5 * 60;

/**
 * Whether the frontend signed this /start-job request in the last five minutes, over the
 * timestamp header and the gzipped bytes as received. Without a secret, nothing passes.
 * Must match `signStartJob` in apps/frontend/src/lib/webhookUtils.ts.
 */
export function isStartJobSigned(
  request: { body: unknown; timestamp?: string; signature?: string },
  secret: string | undefined,
  nowMs = Date.now()
): boolean {
  const { body, timestamp, signature } = request;
  if (!secret || !signature || !timestamp || !/^\d{1,12}$/.test(timestamp)) {
    return false;
  }
  // express.raw leaves a non-Buffer here when the content type isn't JSON or the body is empty.
  if (!Buffer.isBuffer(body)) return false;
  const ageSeconds = Math.abs(nowMs / 1000 - Number(timestamp));
  if (ageSeconds > START_JOB_MAX_AGE_SECONDS) return false;

  const expected = Buffer.from(
    createWebhookSignature(
      Buffer.concat([Buffer.from(`${timestamp}.`), body]),
      secret
    )
  );
  const provided = Buffer.from(signature);
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
}
