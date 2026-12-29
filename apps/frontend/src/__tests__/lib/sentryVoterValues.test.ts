/**
 * @jest-environment node
 *
 * Errors that quote a voter, sent through the real Sentry server SDK with this
 * app's config: nothing about the voter may be in the event. The Postgres
 * version of this is sentryVoterValues.pg.integration.test.ts.
 */
import * as Sentry from "@sentry/nextjs";
import type * as PrismaModule from "@prisma/client";
import { PrivilegeLevel } from "@prisma/client";
import type * as SentryCapture from "~/__tests__/utils/sentryCapture";
import { routeErrorResponse } from "~/app/api/lib/routeErrors";
import { loadCommitteeDetail } from "~/app/api/lib/committeeDetail";
import { loadCommitteeGrid } from "~/app/api/lib/committeeGrid";
import { loadWorkspaceSeed } from "~/app/committees/workspace/loadWorkspaceSeed";
import { parseWorkspaceUrlState } from "~/app/committees/workspace/workspaceUrlState";
import { onRequestError } from "~/instrumentation";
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
jest.mock("~/app/api/lib/committeeDetail", () => ({
  loadCommitteeDetail: jest.fn(),
}));
jest.mock("~/app/api/lib/committeeGrid", () => ({
  loadCommitteeGrid: jest.fn(),
}));

const { Prisma, PrismaClient } =
  jest.requireActual<typeof PrismaModule>("@prisma/client");

let sentry: ReturnType<typeof startServerSentry>;
beforeAll(() => {
  sentry = startServerSentry(Sentry);
});

/** Prisma refuses the invalid date before it connects, and quotes the query. */
async function realPrismaError(): Promise<Error> {
  const prisma = new PrismaClient({
    datasourceUrl: "postgresql://u:p@127.0.0.1:1/none",
  });
  const where = { ...VOTER, DOB: new Date("not a date") };
  const error: unknown = await prisma.voterRecord
    .findMany({ where })
    .catch((e: unknown) => e);
  if (!(error instanceof Prisma.PrismaClientValidationError)) throw error;
  expect(error.message).toContain(`lastName: "${VOTER.lastName}"`);
  return error;
}

const CLEANED_PRISMA_ERROR = {
  type: "PrismaClientValidationError",
  value: expect.stringMatching(
    /^Invalid [\w$.]*findMany\(\) invocation$/,
  ) as string,
};

const request = { method: "POST", url: "https://site.test/api/example" };

async function onlyEvent() {
  const events = await sentry.takeEvents();
  expect(events).toHaveLength(1);
  expect(JSON.stringify(events[0])).not.toMatch(VOTER_VALUES);
  return events[0]!;
}

const ownFrames = (event: Sentry.ErrorEvent) =>
  event.exception?.values?.[0]?.stacktrace?.frames?.filter(({ filename }) =>
    filename?.endsWith("sentryVoterValues.test.ts"),
  );

it("sends a route's Prisma error without the query's values", async () => {
  const error = await realPrismaError();
  // The first failure's console output becomes a breadcrumb of the second.
  routeErrorResponse(error, request);
  await onlyEvent();
  routeErrorResponse(new Error("Saving failed", { cause: error }), request);

  const event = await onlyEvent();
  expect(event.tags).toMatchObject({ route: "POST /api/example" });
  expect(event.exception?.values).toMatchObject([
    CLEANED_PRISMA_ERROR,
    { type: "Error", value: "Saving failed" },
  ]);
  expect(ownFrames(event)).not.toHaveLength(0);
  expect(event.breadcrumbs).toContainEqual(
    expect.objectContaining({
      category: "console",
      message: expect.stringMatching(/findMany\(\) invocation/) as string,
    }),
  );
});

it("tags the Prisma code", async () => {
  const error = new Prisma.PrismaClientKnownRequestError(
    `\nInvalid \`prisma.voterRecord.update()\` invocation:\n\n  lastName: "${VOTER.lastName}"`,
    { code: "P2003", clientVersion: "x", meta: { field_name: VOTER.lastName } },
  );
  routeErrorResponse(error, request);
  expect(await onlyEvent()).toMatchObject({
    tags: { route: "POST /api/example", error_code: "P2003" },
    exception: { values: [{ type: "PrismaClientKnownRequestError" }] },
  });
});

it("drops message lines that parse as stack frames", async () => {
  const { firstName, lastName, street } = VOTER;
  const lines = [
    `c/o ${firstName} ${lastName}:12`,
    `${lastName}/${firstName}:12`,
    `address:/12 ${street}, ${firstName} ${lastName}:4`,
    `    at /${street}:12:1`,
  ];
  routeErrorResponse(new Error(["Bad row", ...lines].join("\n")), request);
  const event = await onlyEvent();
  expect(event.exception?.values?.[0]?.value).toBe("Bad row");
  expect(ownFrames(event)).not.toHaveLength(0);
});

it("cleans what the Committees page reports", async () => {
  const error = await realPrismaError();
  jest.mocked(loadCommitteeDetail).mockRejectedValue(error);
  jest.mocked(loadCommitteeGrid).mockRejectedValue(error);
  const seed = await loadWorkspaceSeed({
    user: { id: "admin-1", privilegeLevel: PrivilegeLevel.Admin },
    termId: "term-1",
    hasMap: false,
    url: parseWorkspaceUrlState(new URLSearchParams()),
  });
  expect(seed).toBeNull();
  expect(await onlyEvent()).toMatchObject({
    tags: { route: "committees/seed", part: "grid" },
    exception: { values: [CLEANED_PRISMA_ERROR] },
  });
});

it("cleans what Next reports while rendering", async () => {
  onRequestError(
    await realPrismaError(),
    { path: "/committees", method: "GET", headers: {} },
    {
      routerKind: "App Router",
      routePath: "/committees",
      routeType: "render",
    },
  );
  const event = await onlyEvent();
  expect(event).toMatchObject({
    exception: { values: [CLEANED_PRISMA_ERROR] },
    contexts: { nextjs: { router_path: "/committees" } },
  });
  expect(ownFrames(event)).not.toHaveLength(0);
});
