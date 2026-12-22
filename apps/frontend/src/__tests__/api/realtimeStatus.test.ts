/**
 * Tests for GET /api/realtimeStatus: whether realtime (Ably) is configured.
 */
import { NextRequest } from "next/server";
import { GET } from "~/app/api/realtimeStatus/route";
import { createMockSession, parseJsonResponse } from "../utils/testUtils";
import { mockAuthSession, mockHasPrivilege } from "../utils/mocks";

const request = () =>
  new NextRequest("http://localhost:3000/api/realtimeStatus");

describe("GET /api/realtimeStatus", () => {
  const originalKey = process.env.ABLY_API_KEY;

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthSession(createMockSession());
    mockHasPrivilege(true);
  });

  afterAll(() => {
    if (originalKey === undefined) delete process.env.ABLY_API_KEY;
    else process.env.ABLY_API_KEY = originalKey;
  });

  it("reports realtime on with an Ably key", async () => {
    process.env.ABLY_API_KEY = "ably-key";
    const res = await GET(request());
    expect(await parseJsonResponse(res)).toEqual({ realtime: true });
  });

  it("reports realtime off without an Ably key", async () => {
    delete process.env.ABLY_API_KEY;
    const res = await GET(request());
    expect(res.status).toBe(200);
    expect(await parseJsonResponse(res)).toEqual({ realtime: false });
  });

  it("requires a signed-in user", async () => {
    mockAuthSession(null);
    const res = await GET(request());
    expect(res.status).toBe(401);
  });
});
