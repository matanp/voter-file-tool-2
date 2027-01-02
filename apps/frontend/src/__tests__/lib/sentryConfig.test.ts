/**
 * The three Sentry configs report only when NEXT_PUBLIC_SENTRY_DSN is set, so
 * local, test and offline runs don't send to the production project. What they
 * do send goes through the shared scrubber.
 */
interface InitOptions {
  dsn?: string;
  enabled?: boolean;
  beforeSend?: (event: object) => unknown;
  beforeSendTransaction?: (event: object) => unknown;
  beforeSendSpan?: (span: object) => unknown;
  integrations?: Array<{ name?: string; options?: unknown }>;
}
const mockInit = jest.fn<void, [InitOptions]>();
let mockReplay: object = {};
jest.mock("@sentry/nextjs", () => ({
  init: (options: InitOptions) => mockInit(options),
  replayIntegration: () => mockReplay,
  prismaIntegration: () => ({ name: "Prisma" }),
  requestDataIntegration: (options: unknown) => ({
    name: "RequestData",
    options,
  }),
}));

const CONFIGS = {
  client: "../../../sentry.client.config",
  server: "../../../sentry.server.config",
  edge: "../../../sentry.edge.config",
};

function initOptionsWith(path: string, dsn: string | undefined) {
  if (dsn === undefined) delete process.env.NEXT_PUBLIC_SENTRY_DSN;
  else process.env.NEXT_PUBLIC_SENTRY_DSN = dsn;
  mockInit.mockClear();
  jest.isolateModules(() => {
    jest.requireActual(path);
  });
  expect(mockInit).toHaveBeenCalledTimes(1);
  return mockInit.mock.calls[0]![0];
}

describe.each(Object.entries(CONFIGS))("sentry.%s.config", (_name, path) => {
  const original = process.env.NEXT_PUBLIC_SENTRY_DSN;
  afterAll(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    else process.env.NEXT_PUBLIC_SENTRY_DSN = original;
  });

  it("reports to the DSN from the environment", () => {
    const dsn = "https://key@o1.ingest.sentry.io/2";
    expect(initOptionsWith(path, dsn)).toEqual(
      expect.objectContaining({ dsn, enabled: true }),
    );
  });

  it.each([undefined, ""])("is off when the DSN is %p", (dsn) => {
    expect(initOptionsWith(path, dsn)).toEqual(
      expect.objectContaining({ enabled: false }),
    );
  });

  it("scrubs errors, transactions and spans", () => {
    const options = initOptionsWith(path, "https://key@o1.ingest.sentry.io/2");
    const token = "ab".repeat(32);
    const event = () => ({
      transaction: `/auth/invite/${token}`,
      request: { cookies: { a: "b" }, data: "body", headers: { cookie: "a=b" } },
    });
    const clean = { transaction: "/auth/invite/:token", request: { headers: {} } };
    expect(options.beforeSend?.(event())).toEqual(clean);
    expect(options.beforeSendTransaction?.(event())).toEqual(clean);
    expect(
      options.beforeSendSpan?.({
        description: `/auth/invite/${token}`,
        data: {},
      }),
    ).toEqual({ description: "/auth/invite/:token", data: {} });
  });
});

describe.each(["server", "edge"] as const)("sentry.%s.config", (name) => {
  it("doesn't attach cookies or bodies in the first place", () => {
    expect(initOptionsWith(CONFIGS[name], undefined).integrations).toContainEqual({
      name: "RequestData",
      options: { include: { cookies: false, data: false } },
    });
  });
});

describe("sentry.client.config", () => {
  it("leaves replay out when the SDK no longer has the recorder options", () => {
    mockReplay = {};
    expect(initOptionsWith(CONFIGS.client, undefined).integrations).toEqual([]);
  });
});
