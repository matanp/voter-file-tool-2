/**
 * The replay scrubber against the real Sentry SDK. It depends on the SDK's
 * private recorder options, so an upgrade that moves them has to fail here.
 */
import { TextDecoder, TextEncoder } from "node:util";
import * as Sentry from "@sentry/nextjs";
import { scrubbedReplayIntegrations } from "~/lib/scrubbedReplay";
import { sentryScrubOptions } from "~/lib/scrubTelemetry";

// Jest resolves the package to its server build, where replay does nothing.
jest.mock("@sentry/nextjs", () =>
  jest.requireActual<typeof Sentry>(
    "../../../node_modules/@sentry/nextjs/build/cjs/client/index.js",
  ),
);

const TOKEN = "0123456789abcdef".repeat(4);

// The SDK records only in a browser, and takes jsdom for Node unless the
// process says it is an Electron renderer.
const nodeProcess = process as unknown as { type?: string };
beforeAll(() => {
  nodeProcess.type = "renderer";
  Object.assign(globalThis, { TextDecoder, TextEncoder });
});
afterAll(() => {
  delete nodeProcess.type;
});

it("records an invite page without its token, or values logged to the console", async () => {
  window.history.replaceState(null, "", `/auth/invite/${TOKEN}`);
  document.body.innerHTML = `<a href="/auth/invite/${TOKEN}">Claim</a>`;

  const sent: string[] = [];
  const decode = (part: unknown): string =>
    part instanceof Uint8Array || Array.isArray(part)
      ? Array.isArray(part)
        ? part.map(decode).join("\n")
        : new TextDecoder().decode(part)
      : typeof part === "string"
        ? part
        : JSON.stringify(part);
  Sentry.init({
    dsn: "https://key@o1.ingest.sentry.io/2",
    ...sentryScrubOptions,
    integrations: scrubbedReplayIntegrations(),
    replaysSessionSampleRate: 1,
    transport: () => ({
      send: (envelope: unknown) => {
        sent.push(decode(envelope));
        return Promise.resolve({});
      },
      flush: () => Promise.resolve(true),
    }),
  });
  // Let the recorder take its first snapshot, then age the session past the
  // SDK's minimum length, below which it sends nothing.
  await new Promise((resolve) => setTimeout(resolve, 50));
  console.warn('Search failed: no match for "Voterly"', { lastName: "Voterly" });
  const start = Date.now();
  const now = jest.spyOn(Date, "now").mockReturnValue(start + 10_000);
  await Sentry.getReplay()?.flush();
  now.mockRestore();

  const all = sent.join("\n");
  expect(all).toContain("replay_event");
  // The page URL and the link, both recorded and both scrubbed.
  expect(all).toContain('"href":"http://localhost/auth/invite/:token"');
  expect(all).toMatch(/"tagName":"a","attributes":\{"href":"[^"]*:token"/);
  expect(all).not.toContain(TOKEN);
  expect(all).toContain("Search failed: no match for");
  expect(all).not.toContain("Voterly");
});
