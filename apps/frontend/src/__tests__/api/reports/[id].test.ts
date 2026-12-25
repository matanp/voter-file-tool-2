/**
 * Tests for GET, PATCH and DELETE /api/reports/[id].
 * Tested: 401/403 auth, 404/400/403 validation, success paths, 500 errors.
 */
import { GET, PATCH, DELETE } from "~/app/api/reports/[id]/route";
import { refusalMetadata } from "~/lib/reportRefusal";
import { getPresignedReadUrl } from "~/lib/s3Utils";
import { NextRequest } from "next/server";
import { PrivilegeLevel, type Report } from "@prisma/client";
import {
  createMockSession,
  createMockRequest,
  createAuthTestSuite,
  expectSuccessResponse,
  expectErrorResponse,
  parseJsonResponse,
  type AuthTestConfig,
  selectedRow,
} from "../../utils/testUtils";
import {
  mockAuthSession,
  mockHasPrivilege,
  prismaMock,
} from "../../utils/mocks";

const REPORT_ID = "report-123";
const USER_ID = "user-456";

const routeContext = { params: Promise.resolve({ id: REPORT_ID }) };
const routeContextMissingParams = { params: undefined };

function createPatchRequest(
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return createMockRequest(
    body,
    {},
    { headers: { "Content-Type": "application/json", ...headers } },
  );
}

describe("/api/reports/[id]", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("GET /api/reports/[id]", () => {
    type StatusRow = Pick<Report, "status" | "fileKey" | "metadata">;
    const getRequest = () =>
      new NextRequest(`http://localhost:3000/api/reports/${REPORT_ID}`);
    const asOwner = () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
    };

    describe("Authentication tests", () => {
      const authTestSuite = createAuthTestSuite(
        {
          endpointName: "/api/reports/[id]",
          requiredPrivilege: "Authenticated",
          mockRequest: getRequest,
        },
        (req) => GET(req, routeContext),
        mockAuthSession,
        mockHasPrivilege,
        () => {
          prismaMock.report.findFirst.mockResolvedValue(
            selectedRow<StatusRow>({
              status: "PROCESSING",
              fileKey: null,
              metadata: null,
            }),
          );
        },
        200,
      );
      authTestSuite.forEach(({ description, runTest }) => {
        it(description, runTest);
      });
    });

    it("looks up only the caller's own, undeleted report", async () => {
      asOwner();
      prismaMock.report.findFirst.mockResolvedValue(
        selectedRow<StatusRow>({
          status: "PROCESSING",
          fileKey: null,
          metadata: null,
        }),
      );

      const res = await GET(getRequest(), routeContext);

      expect(prismaMock.report.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: REPORT_ID, generatedById: USER_ID, deleted: false },
        }),
      );
      expect(await parseJsonResponse(res)).toEqual({
        status: "PROCESSING",
        url: null,
        refusal: null,
      });
      expect(getPresignedReadUrl).not.toHaveBeenCalled();
    });

    it("returns a download URL once the report has a file", async () => {
      asOwner();
      prismaMock.report.findFirst.mockResolvedValue(
        selectedRow<StatusRow>({
          status: "COMPLETED",
          fileKey: "reports/a.pdf",
          metadata: null,
        }),
      );

      const res = await GET(getRequest(), routeContext);

      expect(getPresignedReadUrl).toHaveBeenCalledWith("reports/a.pdf");
      expect(await parseJsonResponse(res)).toEqual({
        status: "COMPLETED",
        url: "https://r2.test/read",
        refusal: null,
      });
    });

    it("returns the reason a job was refused, and nothing else from metadata", async () => {
      asOwner();
      const answer = async (metadata: StatusRow["metadata"]) => {
        prismaMock.report.findFirst.mockResolvedValue(
          selectedRow<StatusRow>({
            status: "FAILED",
            fileKey: null,
            metadata,
          }),
        );
        return parseJsonResponse(await GET(getRequest(), routeContext));
      };

      expect(
        await answer({
          ...refusalMetadata("Too old."),
        } as StatusRow["metadata"]),
      ).toEqual({
        status: "FAILED",
        url: null,
        refusal: "Too old.",
      });
      expect(await answer({ failureReason: "job_lost" })).toEqual({
        status: "FAILED",
        url: null,
        refusal: null,
      });
    });

    it("returns 404 for someone else's or a missing report", async () => {
      asOwner();
      prismaMock.report.findFirst.mockResolvedValue(null);

      const res = await GET(getRequest(), routeContext);
      expect(res.status).toBe(404);
    });
  });

  describe("PATCH /api/reports/[id]", () => {
    describe("Authentication tests", () => {
      const authConfig: AuthTestConfig = {
        endpointName: "/api/reports/[id]",
        requiredPrivilege: "Authenticated",
        mockRequest: () => createPatchRequest({ title: "New Title" }),
      };

      const setupMocks = () => {
        prismaMock.report.findFirst.mockResolvedValue({
          id: REPORT_ID,
          generatedById: USER_ID,
        } as never);
        prismaMock.report.updateMany.mockResolvedValue({ count: 1 } as never);
        prismaMock.report.findUnique.mockResolvedValue({
          id: REPORT_ID,
          title: "New Title",
          generatedBy: { id: USER_ID, name: "U", email: "u@e.com" },
        } as never);
      };

      const authTestSuite = createAuthTestSuite(
        authConfig,
        (req) => PATCH(req, routeContext),
        mockAuthSession,
        mockHasPrivilege,
        setupMocks,
        200,
      );

      authTestSuite.forEach(({ description, runTest }) => {
        it(description, runTest);
      });
    });

    it("should return 404 when params missing", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);

      const response = await PATCH(
        createPatchRequest({ title: "New Title" }),
        routeContextMissingParams,
      );

      await expectErrorResponse(response, 404, "Not found");
    });

    it("should return 400 when request body is invalid JSON", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue({
        id: REPORT_ID,
        generatedById: USER_ID,
      } as never);

      // Use a request whose .json() method always rejects
      const request = new NextRequest("http://localhost:3000/api/reports/1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: "this is not json",
      });
      // Override .json() to simulate unparseable body
      jest
        .spyOn(request, "json")
        .mockRejectedValue(new SyntaxError("Unexpected token"));

      const response = await PATCH(request, routeContext);

      await expectErrorResponse(
        response,
        400,
        "The request body isn't valid JSON",
      );
    });

    it("should return 404 when updateMany returns count 0 (race condition)", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue({
        id: REPORT_ID,
        generatedById: USER_ID,
      } as never);
      prismaMock.report.updateMany.mockResolvedValue({ count: 0 } as never);

      const response = await PATCH(
        createPatchRequest({ title: "New Title" }),
        routeContext,
      );

      await expectErrorResponse(
        response,
        404,
        "Report not found or access denied",
      );
    });

    it("should return 500 when updateMany throws in PATCH", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue({
        id: REPORT_ID,
        generatedById: USER_ID,
      } as never);
      prismaMock.report.updateMany.mockRejectedValue(new Error("DB error"));

      const response = await PATCH(
        createPatchRequest({ title: "New Title" }),
        routeContext,
      );

      await expectErrorResponse(response, 500, "Internal server error");
    });

    it("should return 400 when Content-Type is not application/json", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue({
        id: REPORT_ID,
        generatedById: USER_ID,
      } as never);

      const request = createPatchRequest(
        { title: "New Title" },
        { "Content-Type": "text/plain" },
      );
      const response = await PATCH(request, routeContext);

      await expectErrorResponse(
        response,
        400,
        "Content-Type must be application/json",
      );
    });

    it("should return 404 when report not found or not owned", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue(null);

      const response = await PATCH(
        createPatchRequest({ title: "New Title" }),
        routeContext,
      );

      await expectErrorResponse(
        response,
        404,
        "Report not found or access denied",
      );
    });

    it("should return 403 when non-admin tries to set public", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(false);
      prismaMock.report.findFirst.mockResolvedValue({
        id: REPORT_ID,
        generatedById: USER_ID,
      } as never);

      const response = await PATCH(
        createPatchRequest({ public: true }),
        routeContext,
      );

      await expectErrorResponse(
        response,
        403,
        "Only admins can change public status",
      );
    });

    it.each([
      ["blank", "   "],
      ["over 200 characters", "x".repeat(201)],
    ])("should return 422 when the title is %s", async (_label, title) => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);

      const response = await PATCH(createPatchRequest({ title }), routeContext);

      await expectErrorResponse(response, 422, "Invalid request data");
      expect(prismaMock.report.updateMany).not.toHaveBeenCalled();
    });

    it("should store a trimmed title", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue({
        id: REPORT_ID,
        generatedById: USER_ID,
      } as never);
      prismaMock.report.updateMany.mockResolvedValue({ count: 1 } as never);
      prismaMock.report.findUnique.mockResolvedValue({
        id: REPORT_ID,
        title: "Roster",
      } as never);

      await PATCH(createPatchRequest({ title: "  Roster  " }), routeContext);

      expect(prismaMock.report.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ title: "Roster" }) as unknown,
        }),
      );
    });

    it("should return 400 when no updatable fields provided", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue({
        id: REPORT_ID,
        generatedById: USER_ID,
      } as never);

      const response = await PATCH(createPatchRequest({}), routeContext);

      await expectErrorResponse(response, 400, "No updatable fields provided");
    });

    it("should successfully update title", async () => {
      const updatedReport = {
        id: REPORT_ID,
        title: "Updated Title",
        description: null,
        public: false,
        generatedBy: { id: USER_ID, name: "User", email: "u@e.com" },
      };
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue({
        id: REPORT_ID,
        generatedById: USER_ID,
      } as never);
      prismaMock.report.updateMany.mockResolvedValue({ count: 1 } as never);
      prismaMock.report.findUnique.mockResolvedValue(updatedReport as never);

      const response = await PATCH(
        createPatchRequest({ title: "Updated Title" }),
        routeContext,
      );

      expect(response.status).toBe(200);
      const json = await parseJsonResponse<{ report: { title: string } }>(
        response,
      );
      expect(json.report).toMatchObject({ title: "Updated Title" });
      expect(prismaMock.report.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: REPORT_ID,
            generatedById: USER_ID,
            deleted: false,
          },
          data: { title: "Updated Title" },
        }),
      );
    });

    it("should allow admin to update public", async () => {
      const updatedReport = {
        id: REPORT_ID,
        title: "R",
        public: true,
        generatedBy: { id: USER_ID, name: "User", email: "u@e.com" },
      };
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.Admin },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue({
        id: REPORT_ID,
        generatedById: USER_ID,
      } as never);
      prismaMock.report.updateMany.mockResolvedValue({ count: 1 } as never);
      prismaMock.report.findUnique.mockResolvedValue(updatedReport as never);

      const response = await PATCH(
        createPatchRequest({ public: true }),
        routeContext,
      );

      expect(response.status).toBe(200);
      const json = await parseJsonResponse<{ report: { public: boolean } }>(
        response,
      );
      expect(json.report.public).toBe(true);
    });
  });

  describe("DELETE /api/reports/[id]", () => {
    describe("Authentication tests", () => {
      const authConfig: AuthTestConfig = {
        endpointName: "/api/reports/[id] DELETE",
        requiredPrivilege: "Authenticated",
        mockRequest: () =>
          new NextRequest("http://localhost:3000/api/reports/1"),
      };

      const setupMocks = () => {
        prismaMock.report.findFirst.mockResolvedValue({
          id: REPORT_ID,
          generatedById: USER_ID,
        } as never);
        prismaMock.report.updateMany.mockResolvedValue({ count: 1 } as never);
      };

      const authTestSuite = createAuthTestSuite(
        authConfig,
        (req) => DELETE(req, routeContext),
        mockAuthSession,
        mockHasPrivilege,
        setupMocks,
      );

      authTestSuite.forEach(({ description, runTest }) => {
        it(description, runTest);
      });
    });

    it("should return 404 when params missing", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);

      const response = await DELETE(
        new NextRequest("http://localhost:3000/api/reports/1"),
        routeContextMissingParams,
      );

      await expectErrorResponse(response, 404, "Not found");
    });

    it("should return 404 when report not found or not owned", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue(null);

      const response = await DELETE(
        new NextRequest("http://localhost:3000/api/reports/1"),
        routeContext,
      );

      await expectErrorResponse(
        response,
        404,
        "Report not found or access denied",
      );
    });

    it("should successfully soft-delete report", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue({
        id: REPORT_ID,
        generatedById: USER_ID,
      } as never);
      prismaMock.report.updateMany.mockResolvedValue({ count: 1 } as never);

      const response = await DELETE(
        new NextRequest("http://localhost:3000/api/reports/1"),
        routeContext,
      );

      await expectSuccessResponse(response, { success: true });
      expect(prismaMock.report.updateMany).toHaveBeenCalledWith({
        where: {
          id: REPORT_ID,
          generatedById: USER_ID,
          deleted: false,
        },
        data: { deleted: true },
      });
    });

    it("should return 500 when updateMany throws", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: USER_ID, privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.findFirst.mockResolvedValue({
        id: REPORT_ID,
        generatedById: USER_ID,
      } as never);
      prismaMock.report.updateMany.mockRejectedValue(new Error("DB error"));

      const response = await DELETE(
        new NextRequest("http://localhost:3000/api/reports/1"),
        routeContext,
      );

      await expectErrorResponse(response, 500, "Internal server error");
    });
  });
});
