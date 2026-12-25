/**
 * Tests for POST /api/generateRealtimeToken: realtime on (Ably key set) and off.
 */
import { PrivilegeLevel } from "@prisma/client";
import { NextRequest } from "next/server";
import { POST } from "~/app/api/generateRealtimeToken/route";
import { createMockSession, parseJsonResponse } from "../utils/testUtils";
import { mockAuthSession, mockHasPrivilege } from "../utils/mocks";

const mockCreateTokenRequest = jest.fn<Promise<unknown>, unknown[]>();
jest.mock("ably", () => ({
  Rest: class {
    auth = { createTokenRequest: mockCreateTokenRequest };
  },
}));

const request = () =>
  new NextRequest("http://localhost:3000/api/generateRealtimeToken", {
    method: "POST",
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

    it("returns a token request", async () => {
      const res = await POST(request());
      expect(res.status).toBe(200);
      expect(await parseJsonResponse(res)).toEqual({ keyName: "k" });
    });

    it("limits the token to listening on the user's own report channels", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-7", privilegeLevel: PrivilegeLevel.ReadAccess },
        }),
      );
      await POST(request());
      expect(mockCreateTokenRequest).toHaveBeenCalledWith({
        clientId: "user-7",
        capability: { "report-status:user-7:*": ["subscribe"] },
      });
    });
  });

  describe("without an Ably key", () => {
    beforeEach(() => {
      delete process.env.ABLY_API_KEY;
    });

    it("reports realtime off without creating a token", async () => {
      const res = await POST(request());
      expect(res.status).toBe(503);
      expect(await parseJsonResponse(res)).toEqual(
        expect.objectContaining({ realtime: false }),
      );
      expect(mockCreateTokenRequest).not.toHaveBeenCalled();
    });
  });

  it("requires a signed-in user", async () => {
    mockAuthSession(null);
    const res = await POST(request());
    expect(res.status).toBe(401);
  });
});
