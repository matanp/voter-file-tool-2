import {
  createWebhookSignature,
  postReportCallback,
  validSentryTrace,
} from "../webhookUtils";

/**
 * Tests for webhookUtils.
 * Tested: createWebhookSignature - format, consistency, payload/secret variations, Buffer support.
 * isStartJobSigned is tested with the frontend's signer, in apps/frontend/src/__tests__/lib/startJobSigning.test.ts.
 */
describe("createWebhookSignature", () => {
  const secret = "test-webhook-secret";

  it("returns sha256= prefix", () => {
    const sig = createWebhookSignature("{}", secret);
    expect(sig).toMatch(/^sha256=/);
  });

  it("produces consistent signature for same payload and secret", () => {
    const payload = '{"jobId":"test-1","success":true}';
    const sig1 = createWebhookSignature(payload, secret);
    const sig2 = createWebhookSignature(payload, secret);
    expect(sig1).toBe(sig2);
  });

  it("produces different signatures for different payloads", () => {
    const sig1 = createWebhookSignature("{}", secret);
    const sig2 = createWebhookSignature('{"x":1}', secret);
    expect(sig1).not.toBe(sig2);
  });

  it("produces different signatures for different secrets", () => {
    const payload = "test";
    const sig1 = createWebhookSignature(payload, "secret1");
    const sig2 = createWebhookSignature(payload, "secret2");
    expect(sig1).not.toBe(sig2);
  });

  it("produces 64-character hex digest after sha256=", () => {
    const sig = createWebhookSignature("payload", secret);
    const hexPart = sig.replace(/^sha256=/, "");
    expect(hexPart).toMatch(/^[a-f0-9]{64}$/);
  });

  it("handles Buffer payload", () => {
    const payload = Buffer.from('{"test":true}', "utf8");
    const sig = createWebhookSignature(payload, secret);
    expect(sig).toMatch(/^sha256=[a-f0-9]{64}$/);
  });
});

describe("postReportCallback", () => {
  const fakeFetch = (response: Response) =>
    jest.fn<Promise<Response>, Parameters<typeof fetch>>(async () => response);

  it("POSTs the payload and logs nothing on 2xx", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    const fetchImpl = fakeFetch(new Response("{}", { status: 200 }));
    const onFailure = jest.fn();
    await postReportCallback(
      "http://cb.invalid/x",
      { a: "b" },
      "{}",
      onFailure,
      fetchImpl
    );
    expect(fetchImpl).toHaveBeenCalledWith("http://cb.invalid/x", {
      method: "POST",
      headers: { a: "b" },
      body: "{}",
    });
    expect(error).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("logs and reports a non-2xx response without throwing", async () => {
    const onFailure = jest.fn();
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    const fetchImpl = fakeFetch(
      new Response('{"error":"Invalid payload"}', { status: 400 })
    );
    await expect(
      postReportCallback("http://cb.invalid/x", {}, "{}", onFailure, fetchImpl)
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("returned 400")
    );
    expect(error.mock.calls[0]?.[0]).toContain("Invalid payload");
    // The reported error has the status but not the response body.
    expect(onFailure.mock.calls).toEqual([
      [new Error("Report callback refused with HTTP 400")],
    ]);
    error.mockRestore();
  });

  it("reports a send error once and rethrows it", async () => {
    const onFailure = jest.fn();
    const sendError = new TypeError("fetch failed");
    await expect(
      postReportCallback("http://cb.invalid/x", {}, "{}", onFailure, async () => {
        throw sendError;
      })
    ).rejects.toBe(sendError);
    expect(onFailure.mock.calls).toEqual([[sendError]]);
  });
});

describe("validSentryTrace", () => {
  const ids = `${"a".repeat(32)}-${"b".repeat(16)}`;

  it.each([ids, `${ids}-1`, `${ids}-0`])("accepts %s", (header) => {
    expect(validSentryTrace(header)).toBe(header);
  });

  it.each([undefined, "", "Jane Example", `${ids}-1\r\nx: y`, `${ids}-Jane`])(
    "refuses %j",
    (header) => {
      expect(validSentryTrace(header)).toBeUndefined();
    },
  );
});
