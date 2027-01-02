/**
 * Stack frames from the real Sentry browser SDK, whose parser takes more lines
 * of an error message for frames than the server's does.
 */
import * as Sentry from "@sentry/nextjs";
import { sentryScrubOptions } from "~/lib/scrubTelemetry";

// Jest resolves the package to its server build.
jest.mock("@sentry/nextjs", () =>
  jest.requireActual<typeof Sentry>(
    "../../../node_modules/@sentry/nextjs/build/cjs/client/index.js",
  ),
);

const SCRIPT = "https://site.example/_next/static/chunks/1.js";
const sent: string[] = [];

beforeAll(() => {
  Sentry.init({
    dsn: "https://key@o1.ingest.sentry.io/2",
    ...sentryScrubOptions,
    transport: () => ({
      send: (envelope: unknown) => {
        sent.push(JSON.stringify(envelope));
        return Promise.resolve({});
      },
      flush: () => Promise.resolve(true),
    }),
  });
});

it.each([
  "c/o Jane Voterly:12",
  "Voterly/Jane:12",
  "address:/12 Elm Street, Jane Voterly:4",
  "VOTERLY,JANE,https://example.com/list",
  "VOTERLY,JANE,https://example.com/list:12",
  "https://example.com/jane-voterly",
  "https://example.com/jane-voterly:12",
])("drops the message line %j and keeps the script's frame", async (line) => {
  const error = new Error(`Bad row\n${line}`);
  error.stack = `Error: Bad row\n${line}\n    at save (${SCRIPT}:3:7)`;
  Sentry.captureException(error);
  await Sentry.flush(2000);

  const events = sent.splice(0).filter((e) => e.includes('"exception"'));
  expect(events).toHaveLength(1);
  expect(events[0]).not.toMatch(/voterly|jane|elm street|example\.com/i);
  expect(events[0]).toContain('"filename":"app:///_next/static/chunks/1.js"');
  expect(events[0]).toContain('"value":"Bad row"');
});
