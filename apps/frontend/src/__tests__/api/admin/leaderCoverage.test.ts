import { type NextRequest } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import { GET } from "~/app/api/admin/leader-coverage/route";
import { createMockSession, expectErrorResponse } from "../../utils/testUtils";
import {
  mockAuthSession,
  mockRealPrivilegeHierarchy,
  prismaMock,
} from "../../utils/mocks";

const request = {} as NextRequest;

function expectNothingRead() {
  expect(prismaMock.committeeList.findMany).not.toHaveBeenCalled();
  expect(prismaMock.userJurisdiction.findMany).not.toHaveBeenCalled();
  expect(prismaMock.inviteJurisdiction.findMany).not.toHaveBeenCalled();
}

describe("GET /api/admin/leader-coverage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRealPrivilegeHierarchy();
  });

  it("refuses a signed-out request and reads nothing", async () => {
    mockAuthSession(null);
    expect((await GET(request)).status).toBe(401);
    expectNothingRead();
  });

  it.each([
    PrivilegeLevel.Leader,
    PrivilegeLevel.RequestAccess,
    PrivilegeLevel.ReadAccess,
  ])("refuses %s and reads nothing", async (privilegeLevel) => {
    mockAuthSession(createMockSession({ user: { privilegeLevel } }));
    expect((await GET(request)).status).toBe(403);
    expectNothingRead();
  });

  it("answers 409 when no term is active", async () => {
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
    );
    prismaMock.committeeTerm.findFirst.mockResolvedValue(null);
    await expectErrorResponse(await GET(request), 409);
    expectNothingRead();
  });
});
