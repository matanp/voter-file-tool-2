import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ErrorEvent } from '@sentry/node';

type CheckIn = Record<string, unknown> & { status: string };

/** Listens as Sentry would and keeps what it's sent. `dsn` points the SDK here. */
export async function startSentryListener() {
  const events: ErrorEvent[] = [];
  const checkIns: CheckIn[] = [];
  const bodies: string[] = [];
  const otherItems: string[] = [];

  const server = await listen(async (body) => {
    bodies.push(body);
    // An envelope is a header line, then an item header and a payload line for each item.
    const lines = body.trimEnd().split('\n').slice(1);
    for (let i = 0; i + 1 < lines.length; i += 2) {
      const { type } = JSON.parse(lines[i]!) as { type: string };
      const payload = JSON.parse(lines[i + 1]!);
      if (type === 'event') events.push(payload);
      else if (type === 'check_in') checkIns.push(payload);
      else otherItems.push(type);
    }
    return { status: 200, body: '{}' };
  });
  return {
    dsn: `http://publickey@127.0.0.1:${server.port}/1`,
    events,
    checkIns,
    /** Raw request bodies, to search for values that must not be sent. */
    bodies,
    otherItems,
    close: server.close,
  };
}

type Reply = { status: number; body: string; headers?: http.OutgoingHttpHeaders };

/** A local HTTP server that hands each request body to `reply`. */
export async function listen(
  reply: (body: string, req: http.IncomingMessage) => Promise<Reply> | Reply
) {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      void (async () => {
        const { status, body, headers } = await reply(
          Buffer.concat(chunks).toString('utf8'),
          req
        );
        res.writeHead(status, headers).end(body);
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export async function waitFor(condition: () => boolean, what: string) {
  const deadline = Date.now() + 20_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
