import { refusalMetadata } from "~/lib/reportRefusal";
import { JobStatus, type Report } from "@prisma/client";
import { POST } from "~/app/api/reportComplete/route";
import { reportCompleteVerifier } from "~/app/api/reportComplete/reportCompleteVerifier";
import { createWebhookSignature } from "~/lib/webhookUtils";
import type { NextRequest } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { prismaMock } from "../utils/mocks";
import { selectedRow } from "../utils/testUtils";

const mockPublish = jest.fn<Promise<void>, unknown[]>();
const mockAblyKeys: string[] = [];
jest.mock("ably", () => ({
  Rest: class {
    constructor(key: string) {
      mockAblyKeys.push(key);
    }
    channels = {
      get: (name: string) => ({
        publish: (...args: unknown[]) => mockPublish(name, ...args),
      }),
    };
  },
}));

const TEST_SECRET = "test-webhook-secret";

/** Creates a minimal request-like object for testing the verifier (text, headers.get) and the route label (method, url). */
function createVerifierRequest(
  rawBody: string,
  signature: string | null,
): NextRequest {
  return {
    method: "POST",
    url: "http://localhost/api/reportComplete",
    text: () => Promise.resolve(rawBody),
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "x-webhook-signature" ? signature : null,
    },
  } as unknown as NextRequest;
}

describe("reportCompleteVerifier", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv, WEBHOOK_SECRET: TEST_SECRET };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("throws when WEBHOOK_SECRET is missing", () => {
    delete process.env.WEBHOOK_SECRET;
    const body = '{"success":true,"jobId":"job-1"}';
    const req = createVerifierRequest(
      body,
      createWebhookSignature(body, TEST_SECRET),
    );

    expect(() => reportCompleteVerifier(req)).toThrow(
      "Server configuration error",
    );
  });

  it("throws when x-webhook-signature header is missing", async () => {
    const body = '{"success":true,"jobId":"job-1"}';
    const req = createVerifierRequest(body, null);

    await expect(reportCompleteVerifier(req)).rejects.toThrow(
      "Missing signature",
    );
  });

  it("throws when signature is invalid", async () => {
    const body = '{"success":true,"jobId":"job-1"}';
    const req = createVerifierRequest(body, "sha256=" + "0".repeat(64));

    await expect(reportCompleteVerifier(req)).rejects.toThrow(
      "Invalid signature",
    );
  });

  it("returns { rawBody } when signature is valid", async () => {
    const rawBody = '{"success":true,"jobId":"job-1"}';
    const signature = createWebhookSignature(rawBody, TEST_SECRET);
    const req = createVerifierRequest(rawBody, signature);

    const result = await reportCompleteVerifier(req);

    expect(result).toEqual({ rawBody });
    expect(result.rawBody).toBe(rawBody);
  });
});

describe("POST /api/reportComplete", () => {
  const originalEnv = process.env;

  function signedRequest(payload: unknown): NextRequest {
    const rawBody = JSON.stringify(payload);
    return createVerifierRequest(
      rawBody,
      createWebhookSignature(rawBody, TEST_SECRET),
    );
  }

  const JOB_ID = "cjld2cjxh0000qzrmn831i7rn";
  const completed = { success: true, jobId: JOB_ID, url: "reports/a.pdf" };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      WEBHOOK_SECRET: TEST_SECRET,
      ABLY_API_KEY: "ably-key",
    };
    mockPublish.mockReset().mockResolvedValue(undefined);
    mockAblyKeys.length = 0;
    prismaMock.report.findUnique.mockResolvedValue(
      selectedRow<
        Pick<Report, "status" | "metadata" | "generatedById" | "attempt">
      >({
        status: JobStatus.PROCESSING,
        metadata: null,
        generatedById: "user-7",
        attempt: 1,
      }),
    );
    prismaMock.report.updateMany.mockResolvedValue({ count: 1 });
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.mocked(console.error).mockRestore();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("saves the report, then publishes its status when Ably is configured", async () => {
    const res = await POST(signedRequest(completed));

    expect(res.status).toBe(200);
    expect(prismaMock.report.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: JOB_ID, attempt: 1 },
        data: expect.objectContaining({
          status: JobStatus.COMPLETED,
          fileKey: "reports/a.pdf",
        }) as unknown,
      }),
    );
    expect(mockAblyKeys).toEqual(["ably-key"]);
    // Exactly these fields: no file URL.
    expect(mockPublish).toHaveBeenCalledWith(
      `report-status:user-7:${JOB_ID}`,
      "report",
      { jobId: JOB_ID, status: JobStatus.COMPLETED },
    );
    expect(
      prismaMock.report.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(mockPublish.mock.invocationCallOrder[0]!);
  });

  describe("for a report that is already failed", () => {
    const found = (metadata: Report["metadata"]) =>
      prismaMock.report.findUnique.mockResolvedValue(
        selectedRow<
          Pick<Report, "status" | "metadata" | "generatedById" | "attempt">
        >({
          status: JobStatus.FAILED,
          metadata,
          generatedById: "user-7",
          attempt: 1,
        }),
      );
    const LOST = { failureReason: "job_lost" };

    beforeEach(() => {
      jest.spyOn(console, "warn").mockImplementation(() => undefined);
    });
    afterEach(() => {
      jest.mocked(console.warn).mockRestore();
    });

    it("skips a success when the job itself had failed", async () => {
      found(null);
      const res = await POST(signedRequest(completed));

      expect(await res.json()).toEqual({ received: true, skipped: true });
      expect(prismaMock.report.updateMany).not.toHaveBeenCalled();
    });

    it("skips a failure for a report counted as lost", async () => {
      found(LOST);
      const res = await POST(
        signedRequest({ success: false, jobId: JOB_ID, error: "boom" }),
      );

      expect(await res.json()).toEqual({ received: true, skipped: true });
      expect(prismaMock.report.updateMany).not.toHaveBeenCalled();
    });
  });

  it("skips an answer when the report is rerun just before the save", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    prismaMock.report.updateMany.mockResolvedValue({ count: 0 });

    const res = await POST(signedRequest(completed));

    expect(await res.json()).toEqual({ received: true, skipped: true });
    expect(mockPublish).not.toHaveBeenCalled();
    jest.mocked(console.warn).mockRestore();
  });

  it("publishes a rerun's status under the report's own id", async () => {
    prismaMock.report.findUnique.mockResolvedValue(
      selectedRow<
        Pick<Report, "status" | "metadata" | "generatedById" | "attempt">
      >({
        status: JobStatus.PROCESSING,
        metadata: null,
        generatedById: "user-7",
        attempt: 2,
      }),
    );

    await POST(signedRequest({ ...completed, jobId: `${JOB_ID}r2` }));

    expect(mockPublish).toHaveBeenCalledWith(
      `report-status:user-7:${JOB_ID}`,
      "report",
      { jobId: JOB_ID, status: JobStatus.COMPLETED },
    );
  });

  it.each([
    ["the reason for a refusal", "Too old.", refusalMetadata("Too old.")],
    ["no reason for any other error", undefined, undefined],
  ])("saves %s", async (_name, refusal, metadata) => {
    await POST(
      signedRequest({ success: false, jobId: JOB_ID, error: "boom", refusal }),
    );

    const [args] = prismaMock.report.updateMany.mock.calls[0]!;
    expect(args.data.status).toBe(JobStatus.FAILED);
    expect(args.data.metadata).toEqual(metadata);
  });

  it("answers a payload that fails the schema with a 422 and saves nothing", async () => {
    const res = await POST(signedRequest({ success: true }));

    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toEqual({
      error: "Invalid request data",
      details: [expect.objectContaining({ path: ["jobId"] })],
    });
    expect(prismaMock.report.updateMany).not.toHaveBeenCalled();
  });

  it("logs, reports and returns which metadata field was wrong", async () => {
    jest.mocked(Sentry.captureException).mockClear();
    const res = await POST(
      signedRequest({
        success: true,
        jobId: JOB_ID,
        metadata: {
          recordsProcessed: "3",
          recordsCreated: 1,
          recordsUpdated: 2,
          dropdownsUpdated: false,
        },
      }),
    );

    expect(res.status).toBe(422);
    expect(JSON.stringify(await res.json())).toContain(
      '"path":["recordsProcessed"]',
    );
    expect(console.error).toHaveBeenCalledWith(
      "Report callback failed validation:",
      expect.objectContaining({ name: "ZodError" }),
    );
    expect(Sentry.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ name: "ZodError" }),
      {
        tags: { route: "POST /api/reportComplete" },
        extra: {
          failedFields: [
            "metadata.recordsProcessed (invalid_type)",
            "metadata.warnings (invalid_type)",
          ],
        },
      },
    );
  });

  it("saves the report and skips Ably when no key is set", async () => {
    delete process.env.ABLY_API_KEY;

    const res = await POST(signedRequest(completed));

    expect(res.status).toBe(200);
    expect(prismaMock.report.updateMany).toHaveBeenCalledTimes(1);
    expect(mockAblyKeys).toEqual([]);
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it("publishes a failure without its error text", async () => {
    await POST(
      signedRequest({ success: false, jobId: JOB_ID, error: "Jane Example" }),
    );

    expect(mockPublish).toHaveBeenCalledWith(
      `report-status:user-7:${JOB_ID}`,
      "report",
      { jobId: JOB_ID, status: JobStatus.FAILED },
    );
  });

  it("still succeeds when the publish fails after the report is saved", async () => {
    mockPublish.mockRejectedValue(new Error("ably down"));

    const res = await POST(
      signedRequest({ success: false, jobId: JOB_ID, error: "boom" }),
    );

    expect(res.status).toBe(200);
    expect(prismaMock.report.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: JobStatus.FAILED }) as unknown,
      }),
    );
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("Ably status publish failed"),
      expect.any(Error),
    );
  });
});
