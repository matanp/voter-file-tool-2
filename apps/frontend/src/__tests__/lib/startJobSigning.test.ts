import { gzipSync } from "node:zlib";
import { createWebhookSignature, signStartJob } from "~/lib/webhookUtils";
import { isStartJobSigned } from "../../../../report-server/src/webhookUtils";

const SECRET = "start-job-secret";
const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const body = gzipSync(JSON.stringify({ name: "Zoë Example" }));

const signed = (overrides: Record<string, unknown> = {}) => {
  const headers = signStartJob(body, SECRET, NOW);
  return {
    body,
    timestamp: headers["x-webhook-timestamp"],
    signature: headers["x-webhook-signature"],
    ...overrides,
  };
};

describe("/start-job signing, frontend to report server", () => {
  it("accepts what the frontend signs, for bytes over 0x7f", () => {
    expect(body.some((byte) => byte >= 0x80)).toBe(true);
    expect(isStartJobSigned(signed(), SECRET, NOW)).toBe(true);
  });

  it("refuses a signature over the bytes read as a string", () => {
    const signature = createWebhookSignature(
      `${NOW / 1000}.${body.toString("binary")}`,
      SECRET,
    );
    expect(isStartJobSigned(signed({ signature }), SECRET, NOW)).toBe(false);
  });

  it.each([
    ["no signature", { signature: undefined }],
    ["no timestamp", { timestamp: undefined }],
    ["a malformed signature", { signature: "sha256=é" }],
    ["a timestamp that isn't a number", { timestamp: "soon" }],
    ["another timestamp", { timestamp: String(NOW / 1000 + 1) }],
    ["another body", { body: gzipSync("{}") }],
    ["a body that isn't bytes", { body: {} }],
  ])("refuses %s", (_, overrides) => {
    expect(isStartJobSigned(signed(overrides), SECRET, NOW)).toBe(false);
  });

  it("refuses another secret, and everything when it has none", () => {
    expect(isStartJobSigned(signed(), "other", NOW)).toBe(false);
    expect(isStartJobSigned(signed(), undefined, NOW)).toBe(false);
    const headers = signStartJob(body, "", NOW);
    const signature = headers["x-webhook-signature"];
    expect(isStartJobSigned(signed({ signature }), "", NOW)).toBe(false);
  });

  it("allows five minutes either way", () => {
    for (const side of [-1, 1]) {
      const at = (ms: number) =>
        isStartJobSigned(signed(), SECRET, NOW + side * ms);
      expect(at(5 * MINUTE)).toBe(true);
      expect(at(5 * MINUTE + 1000)).toBe(false);
    }
  });
});
