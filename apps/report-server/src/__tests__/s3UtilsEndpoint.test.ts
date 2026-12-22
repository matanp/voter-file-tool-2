/**
 * s3Utils talks to Cloudflare R2 by default; R2_ENDPOINT points it at another
 * S3-compatible store.
 */
type ClientConfig = {
  endpoint?: string;
  requestHandler?: { socketTimeout?: number };
};
const mockClientConfigs: ClientConfig[] = [];
// dotenv would load a local .env over the values under test.
jest.mock('dotenv', () => ({ config: () => ({}) }));
jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: class {
    constructor(config: ClientConfig) {
      mockClientConfigs.push(config);
    }
  },
}));
jest.mock('@aws-sdk/lib-storage', () => ({ Upload: class {} }));
jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn() }));

function endpointWith(r2Endpoint: string | undefined): string | undefined {
  const saved = { ...process.env };
  process.env.R2_ACCOUNT_ID = 'acct123';
  if (r2Endpoint === undefined) delete process.env.R2_ENDPOINT;
  else process.env.R2_ENDPOINT = r2Endpoint;
  try {
    jest.isolateModules(() => {
      jest.requireActual('../s3Utils');
    });
    return mockClientConfigs.at(-1)?.endpoint;
  } finally {
    process.env = saved;
  }
}

describe('s3Utils endpoint', () => {
  it.each([undefined, ''])(
    "uses the account's R2 URL when R2_ENDPOINT is %p",
    (value) => {
      expect(endpointWith(value)).toBe(
        'https://acct123.r2.cloudflarestorage.com'
      );
    }
  );

  it('uses R2_ENDPOINT when set', () => {
    expect(endpointWith('http://127.0.0.1:9000')).toBe('http://127.0.0.1:9000');
  });
});

it('gives up on a transfer that stops moving', () => {
  endpointWith(undefined);
  expect(mockClientConfigs.at(-1)?.requestHandler?.socketTimeout).toBeGreaterThan(0);
});
