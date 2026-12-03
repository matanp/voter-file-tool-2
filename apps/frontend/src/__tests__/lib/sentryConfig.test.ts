/**
 * The three Sentry configs report only when NEXT_PUBLIC_SENTRY_DSN is set, so
 * local, test and offline runs don't send to the production project.
 */
const mockInit = jest.fn<void, [{ dsn?: string; enabled?: boolean }]>();
jest.mock("@sentry/nextjs", () => ({
  init: (options: { dsn?: string; enabled?: boolean }) => mockInit(options),
  replayIntegration: () => ({}),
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
});
