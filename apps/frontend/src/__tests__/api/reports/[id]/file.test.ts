/**
 * Tests for GET /api/reports/[id]/file. Who may read which report is
 * `findReportFile`'s rule, tested against PostgreSQL in
 * lib/reportsHub.pg.integration.test.ts; here it is mocked.
 */
import { GET } from "~/app/api/reports/[id]/file/route";
import { NextRequest } from "next/server";
import { getPresignedReadUrl } from "~/lib/s3Utils";
import {
  createMockSession,
  createAuthTestSuite,
  expectErrorResponse,
  type AuthTestConfig,
} from "../../../utils/testUtils";
import { mockAuthSession, mockHasPrivilege } from "../../../utils/mocks";

const mockFindReportFile = jest.fn();
jest.mock("~/lib/reportsHub", () => ({
  findReportFile: (...args: unknown[]): unknown => mockFindReportFile(...args),
}));

const PDF = {
  key: "reports/r1.pdf",
  fileName: "LD 17 vacancies.pdf",
  contentType: "application/pdf",
};

function get(query = "", context: unknown = { params: Promise.resolve({ id: "r1" }) }) {
  return GET(
    new NextRequest(`http://localhost:3000/api/reports/r1/file${query}`),
    context,
  );
}

function signIn() {
  const session = createMockSession();
  mockAuthSession(session);
  mockHasPrivilege(true);
  return session;
}

describe("GET /api/reports/[id]/file", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFindReportFile.mockResolvedValue(PDF);
  });

  describe("Authentication tests", () => {
    const authConfig: AuthTestConfig = {
      endpointName: "/api/reports/[id]/file",
      requiredPrivilege: "Authenticated",
      mockRequest: () =>
        new NextRequest("http://localhost:3000/api/reports/r1/file"),
    };

    // The suite reads a success as JSON; the signed-in 302 is tested below.
    createAuthTestSuite(
      authConfig,
      (req) => GET(req, { params: Promise.resolve({ id: "r1" }) }),
      mockAuthSession,
      mockHasPrivilege,
    )
      .filter(({ testCase }) => testCase.expectedStatus >= 400)
      .forEach(({ description, runTest }) => {
        it(description, runTest);
      });
  });

  it("redirects to a 5-minute download URL for a report the user can see", async () => {
    const session = signIn();

    const response = await get();

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://r2.test/read");
    expect(mockFindReportFile).toHaveBeenCalledWith(session.user.id, "r1");
    expect(getPresignedReadUrl).toHaveBeenCalledWith("reports/r1.pdf", 300, {
      contentDisposition: `attachment; filename="LD 17 vacancies.pdf"; filename*=UTF-8''LD%2017%20vacancies.pdf`,
      contentType: "application/pdf",
    });
  });

  it("serves the file inline when asked", async () => {
    signIn();

    await get("?disposition=inline");

    expect(jest.mocked(getPresignedReadUrl).mock.calls[0]![2]).toMatchObject({
      contentDisposition: expect.stringMatching(/^inline; /) as unknown,
    });
  });

  it("falls back to a download for an unknown disposition", async () => {
    signIn();

    const response = await get("?disposition=bogus");

    expect(response.status).toBe(302);
    expect(jest.mocked(getPresignedReadUrl).mock.calls[0]![2]).toMatchObject({
      contentDisposition: expect.stringMatching(/^attachment; /) as unknown,
    });
  });

  it("keeps the header valid for a name with quotes, newlines and non-ASCII", async () => {
    signIn();
    mockFindReportFile.mockResolvedValue({
      key: "reports/r1.pdf",
      fileName: 'Peña "LD 17"\r\n – list.pdf',
      contentType: null,
    });

    await get();

    expect(getPresignedReadUrl).toHaveBeenCalledWith("reports/r1.pdf", 300, {
      contentDisposition: `attachment; filename="Pe_a LD 17 _ list.pdf"; filename*=UTF-8''Pe%C3%B1a%20LD%2017%20%E2%80%93%20list.pdf`,
    });
  });

  it("returns 404 when the user can't see the report or it has no file", async () => {
    signIn();
    mockFindReportFile.mockResolvedValue(null);

    await expectErrorResponse(await get(), 404, "Not found");
    expect(getPresignedReadUrl).not.toHaveBeenCalled();
  });

  it("returns 404 without route params", async () => {
    signIn();

    await expectErrorResponse(await get("", { params: undefined }), 404, "Not found");
  });

  it("returns 500 when the URL can't be signed", async () => {
    signIn();
    jest.mocked(getPresignedReadUrl).mockRejectedValueOnce(new Error("R2 down"));
    jest.spyOn(console, "error").mockImplementation(() => undefined);

    await expectErrorResponse(await get(), 500, "Internal server error");
  });
});
