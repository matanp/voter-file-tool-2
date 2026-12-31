/**
 * Tests for GET /api/reports/formOptions, the Generate report drawer's choices.
 * loadScopedReportFormData is tested in lib/loadScopedReportFormData.test.ts.
 */
import { GET } from "~/app/api/reports/formOptions/route";
import { NextRequest } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import {
  createMockSession,
  createAuthTestSuite,
  expectErrorResponse,
  parseJsonResponse,
  type AuthTestConfig,
} from "../../utils/testUtils";
import {
  jurisdictionRow,
  mockAuthSession,
  prismaMock,
} from "../../utils/mocks";

const request = () =>
  new NextRequest("http://localhost:3000/api/reports/formOptions");

describe("GET /api/reports/formOptions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prismaMock.committeeList.findMany.mockResolvedValue([]);
    prismaMock.userJurisdiction.findMany.mockResolvedValue([]);
  });

  describe("Authentication tests", () => {
    const authConfig: AuthTestConfig = {
      endpointName: "/api/reports/formOptions",
      requiredPrivilege: PrivilegeLevel.Leader,
      mockRequest: request,
    };
    createAuthTestSuite(
      authConfig,
      GET,
      mockAuthSession,
    ).forEach(({ description, runTest }) => {
      it(description, runTest);
    });
  });

  it("gives a Leader only their own assignments, whatever the query says", async () => {
    const session = createMockSession({
      user: { privilegeLevel: PrivilegeLevel.Leader },
    });
    mockAuthSession(session);
    prismaMock.userJurisdiction.findMany.mockResolvedValue([
      jurisdictionRow("ROCHESTER", 17),
    ]);

    const response = await GET(
      new NextRequest(
        "http://localhost:3000/api/reports/formOptions?actingPrivilege=Admin",
      ),
    );

    expect(await parseJsonResponse(response)).toEqual({
      privilegeLevel: PrivilegeLevel.Leader,
      committeeLists: [],
      leaderAssignments: [{ cityTown: "ROCHESTER", legDistrict: 17 }],
    });
    expect(prismaMock.userJurisdiction.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ userId: session.user.id }) as unknown,
    });
  });

  it("never looks up jurisdictions for a Leader session without a user id", async () => {
    mockAuthSession(
      createMockSession({
        user: { id: undefined, privilegeLevel: PrivilegeLevel.Leader },
      }),
    );
    // Prisma drops an undefined userId, so the query would return other Leaders' rows.
    prismaMock.userJurisdiction.findMany.mockResolvedValue([
      jurisdictionRow("BRIGHTON", null),
    ]);

    await expectErrorResponse(await GET(request()), 401, "Please log in");
    expect(prismaMock.userJurisdiction.findMany).not.toHaveBeenCalled();
  });

  it("returns 500 when the choices can't be loaded", async () => {
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
    );
    prismaMock.committeeList.findMany.mockRejectedValue(new Error("db down"));

    await expectErrorResponse(
      await GET(request()),
      500,
      "Internal server error",
    );
  });
});
