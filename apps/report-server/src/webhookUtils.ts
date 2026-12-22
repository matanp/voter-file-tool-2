import { createHmac } from 'crypto';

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
