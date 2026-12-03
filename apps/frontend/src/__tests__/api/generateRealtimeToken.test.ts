/**
 * Tests for /api/generateRealtimeToken: realtime on (Ably key set) and off.
 */
import { NextRequest } from "next/server";
import { GET, POST } from "~/app/api/generateRealtimeToken/route";
import { createMockSession, parseJsonResponse } from "../utils/testUtils";
import { mockAuthSession, mockHasPrivilege } from "../utils/mocks";

const mockCreateTokenRequest = jest.fn<Promise<unknown>, unknown[]>();
jest.mock("ably", () => ({
  Rest: class {
    auth = { createTokenRequest: mockCreateTokenRequest };
  },
}));

const request = (method: "GET" | "POST") =>
  new NextRequest("http://localhost:3000/api/generateRealtimeToken", {
    method,
  });

describe("/api/generateRealtimeToken", () => {
  const originalKey = process.env.ABLY_API_KEY;

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthSession(createMockSession());
    mockHasPrivilege(true);
    mockCreateTokenRequest.mockResolvedValue({ keyName: "k" });
  });

  afterAll(() => {
    if (originalKey === undefined) delete process.env.ABLY_API_KEY;
    else process.env.ABLY_API_KEY = originalKey;
  });

  describe("with an Ably key", () => {
    beforeEach(() => {
      process.env.ABLY_API_KEY = "ably-key";
    });

    it("GET reports realtime on", async () => {
      const res = await GET(request("GET"));
      expect(await parseJsonResponse(res)).toEqual({ realtime: true });
    });

    it("POST returns a token request", async () => {
      const res = await POST(request("POST"));
      expect(res.status).toBe(200);
      expect(await parseJsonResponse(res)).toEqual({ keyName: "k" });
    });
  });

  describe("without an Ably key", () => {
    beforeEach(() => {
      delete process.env.ABLY_API_KEY;
    });

    it("GET reports realtime off", async () => {
      const res = await GET(request("GET"));
      expect(res.status).toBe(200);
      expect(await parseJsonResponse(res)).toEqual({ realtime: false });
    });

    it("POST reports realtime off without creating a token", async () => {
      const res = await POST(request("POST"));
      expect(res.status).toBe(503);
      expect(await parseJsonResponse(res)).toEqual(
        expect.objectContaining({ realtime: false }),
      );
      expect(mockCreateTokenRequest).not.toHaveBeenCalled();
    });
  });

  it("requires a signed-in user", async () => {
    mockAuthSession(null);
    const res = await GET(request("GET"));
    expect(res.status).toBe(401);
  });
});
