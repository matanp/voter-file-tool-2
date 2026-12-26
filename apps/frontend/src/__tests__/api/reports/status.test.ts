/**
 * Tests for GET /api/reports/status, the /reports page's job-status poll.
 * loadReportJobsStatus is tested in lib/reportsHub.test.ts.
 */
import { GET } from "~/app/api/reports/status/route";
import { NextRequest } from "next/server";
import {
  createMockSession,
  createAuthTestSuite,
  expectErrorResponse,
  parseJsonResponse,
  type AuthTestConfig,
} from "../../utils/testUtils";
import { mockAuthSession, mockHasPrivilege } from "../../utils/mocks";

const mockLoadReportJobsStatus = jest.fn();
jest.mock("~/lib/reportsHub", () => ({
  loadReportJobsStatus: (...args: unknown[]): unknown =>
    mockLoadReportJobsStatus(...args),
}));

const STATUS = { signature: "a|2", running: 1, failed: 2, recent: [] };

function get() {
  return GET(new NextRequest("http://localhost:3000/api/reports/status"));
}

describe("GET /api/reports/status", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLoadReportJobsStatus.mockResolvedValue(STATUS);
  });

  describe("Authentication tests", () => {
    const authConfig: AuthTestConfig = {
      endpointName: "/api/reports/status",
      requiredPrivilege: "Authenticated",
      mockRequest: () =>
        new NextRequest("http://localhost:3000/api/reports/status"),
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

  it("returns the session user's job status", async () => {
    const session = createMockSession();
    mockAuthSession(session);
    mockHasPrivilege(true);

    const response = await get();

    expect(response.status).toBe(200);
    expect(await parseJsonResponse(response)).toEqual(STATUS);
    expect(mockLoadReportJobsStatus).toHaveBeenCalledWith(session.user.id);
  });

  it("returns 500 when the status can't be loaded", async () => {
    mockAuthSession(createMockSession());
    mockHasPrivilege(true);
    mockLoadReportJobsStatus.mockRejectedValue(new Error("db down"));

    await expectErrorResponse(await get(), 500, "Internal server error");
  });
});
