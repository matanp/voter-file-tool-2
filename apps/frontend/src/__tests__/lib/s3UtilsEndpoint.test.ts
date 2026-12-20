/**
 * s3Utils talks to Cloudflare R2 by default; R2_ENDPOINT points it at another
 * S3-compatible store. jest.setup mocks s3Utils, so load the real module.
 */
const mockClientConfigs: Array<{ endpoint?: string }> = [];
jest.mock("server-only", () => ({}));
jest.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    constructor(config: { endpoint?: string }) {
      mockClientConfigs.push(config);
    }
  },
}));
jest.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: jest.fn() }));

function endpointWith(
  env: Record<string, string | undefined>,
): string | undefined {
  const saved = { ...process.env };
  Object.assign(process.env, {
    R2_ACCESS_KEY_ID: "id",
    R2_SECRET_ACCESS_KEY: "secret",
    R2_ACCOUNT_ID: "acct123",
  });
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    jest.isolateModules(() => {
      jest.requireActual("~/lib/s3Utils");
    });
    return mockClientConfigs.at(-1)?.endpoint;
  } finally {
    process.env = saved;
  }
}

describe("s3Utils endpoint", () => {
  it.each([undefined, ""])(
    "uses the account's R2 URL when R2_ENDPOINT is %p",
    (value) => {
      expect(endpointWith({ R2_ENDPOINT: value })).toBe(
        "https://acct123.r2.cloudflarestorage.com",
      );
    },
  );

  it("uses R2_ENDPOINT when set", () => {
    expect(endpointWith({ R2_ENDPOINT: "http://127.0.0.1:9000" })).toBe(
      "http://127.0.0.1:9000",
    );
  });
});
