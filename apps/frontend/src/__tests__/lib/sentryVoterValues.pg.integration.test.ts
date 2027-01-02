/**
 * A real Postgres error that quotes a voter, sent through the real Sentry
 * server SDK with this app's config: the values may not be in the event.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`; skips without a local
 * test URL. It only reads.
 */
import type { PrismaClient } from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import type * as SentryCapture from "~/__tests__/utils/sentryCapture";
import { routeErrorResponse } from "~/app/api/lib/routeErrors";
import {
  startServerSentry,
  VOTER,
  VOTER_VALUES,
} from "~/__tests__/utils/sentryCapture";

jest.mock("@sentry/nextjs", () =>
  jest
    .requireActual<typeof SentryCapture>("~/__tests__/utils/sentryCapture")
    .sentryWithTransport(),
);

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

describePg("Postgres errors in Sentry events (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let sentry: ReturnType<typeof startServerSentry>;

  beforeAll(async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    sentry = startServerSentry(Sentry);
    prisma = (await import("~/lib/prisma")).default;
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    sentry.stop();
    if (prisma) await prisma.$disconnect();
  });

  it.each([
    ["a bad value", `SELECT '${VOTER.lastName}'::int`],
    ["a syntax error", `SELECT 1 "${VOTER.firstName}" "${VOTER.lastName}"`],
  ])("sends %s without the value", async (_name, sql) => {
    const error: unknown = await prisma
      .$queryRawUnsafe(sql)
      .catch((e: unknown) => e);
    expect(String(error)).toContain(VOTER.lastName);

    const request = { method: "POST", url: "https://site.test/api/example" };
    routeErrorResponse(error, request);
    const events = await sentry.takeEvents();
    // Its event carries the first one's console output. The SDK skips an error
    // it has already sent, so this is a new one.
    routeErrorResponse(new Error("Saving failed", { cause: error }), request);

    events.push(...(await sentry.takeEvents()));
    expect(events).toHaveLength(2);
    expect(events[1]?.breadcrumbs).toContainEqual(
      expect.objectContaining({ category: "console" }),
    );
    expect(JSON.stringify(events)).not.toMatch(VOTER_VALUES);
    expect(events[0]).toMatchObject({
      tags: { route: "POST /api/example", error_code: "P2010" },
      exception: {
        values: [
          {
            type: "PrismaClientKnownRequestError",
            value: expect.stringMatching(
              /^Invalid \S+\(\) invocation$/,
            ) as string,
          },
        ],
      },
    });
  });
});
