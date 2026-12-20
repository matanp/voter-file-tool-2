/**
 * Tests for GET /api/reports, the /reports page's list. The route checks the
 * session and parses the query; loadReportsHub (tested in
 * lib/reportsHub.test.ts) builds the list.
 */
import { GET } from "~/app/api/reports/route";
import { NextRequest } from "next/server";
import {
  createMockSession,
  createAuthTestSuite,
  expectErrorResponse,
  parseJsonResponse,
  type AuthTestConfig,
} from "../utils/testUtils";
import { mockAuthSession, mockHasPrivilege } from "../utils/mocks";

const mockLoadReportsHub = jest.fn();
jest.mock("~/lib/reportsHub", () => ({
  loadReportsHub: (...args: unknown[]): unknown => mockLoadReportsHub(...args),
}));

const HUB = { filter: "all", pinned: [], reports: [], page: 1 };

function get(query = "") {
  return GET(new NextRequest(`http://localhost:3000/api/reports${query}`));
}

describe("GET /api/reports", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLoadReportsHub.mockResolvedValue(HUB);
  });

  describe("Authentication tests", () => {
    const authConfig: AuthTestConfig = {
      endpointName: "/api/reports",
      requiredPrivilege: "Authenticated",
      mockRequest: () => new NextRequest("http://localhost:3000/api/reports"),
    };

    createAuthTestSuite(
      authConfig,
      GET,
      mockAuthSession,
      mockHasPrivilege,
    ).forEach(({ description, runTest }) => {
      it(description, runTest);
    });
  });

  it("returns the list for the session user, with the filter and page asked for", async () => {
    const session = createMockSession();
    mockAuthSession(session);
    mockHasPrivilege(true);

    const response = await get("?filter=failed&page=2");

    expect(response.status).toBe(200);
    expect(await parseJsonResponse(response)).toEqual(HUB);
    expect(mockLoadReportsHub).toHaveBeenCalledWith(session.user.id, {
      filter: "failed",
      page: 2,
    });
  });

  it("falls back to All and page 1 for a bad query", async () => {
    const session = createMockSession();
    mockAuthSession(session);
    mockHasPrivilege(true);

    const response = await get("?filter=everyone&page=abc");

    expect(response.status).toBe(200);
    expect(mockLoadReportsHub).toHaveBeenCalledWith(session.user.id, {
      filter: "all",
      page: 1,
    });
  });

  it("returns 500 when the list can't be loaded", async () => {
    mockAuthSession(createMockSession());
    mockHasPrivilege(true);
    mockLoadReportsHub.mockRejectedValue(
      new Error("Database connection failed"),
    );

    await expectErrorResponse(await get(), 500, "Internal Server Error");
  });
});
