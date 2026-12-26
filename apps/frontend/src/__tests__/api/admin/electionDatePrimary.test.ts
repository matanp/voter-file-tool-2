/**
 * PATCH /api/admin/electionDates/[id]: an Admin marks a date as a primary, or
 * not. Petitions offer only primaries.
 */
jest.mock("next/cache", () => ({
  revalidatePath: jest.fn(),
}));

import { PrivilegeLevel } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { PATCH } from "~/app/api/admin/electionDates/[id]/route";
import {
  createMockSession,
  createMockRequest,
  expectAuditLogCreate,
  parseJsonResponse,
  type ErrorResponseBody,
} from "../../utils/testUtils";
import {
  mockAuthSession,
  mockRealPrivilegeHierarchy,
  prismaMock,
} from "../../utils/mocks";

const date = new Date(Date.UTC(2027, 5, 22));
const routeContext = (id: string) => ({ params: Promise.resolve({ id }) });
const patch = (body: unknown, id = "9") =>
  PATCH(createMockRequest(body, {}, { method: "PATCH" }), routeContext(id));
const signInAs = (privilegeLevel: PrivilegeLevel) =>
  mockAuthSession(
    createMockSession({ user: { id: "user-1", privilegeLevel } }),
  );

describe("PATCH /api/admin/electionDates/[id]", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRealPrivilegeHierarchy();
    signInAs(PrivilegeLevel.Admin);
    prismaMock.electionDate.findUnique.mockResolvedValue({
      id: 9,
      date,
      isPrimary: false,
    });
    prismaMock.electionDate.update.mockResolvedValue({
      id: 9,
      date,
      isPrimary: true,
    });
  });

  it.each([PrivilegeLevel.Leader, PrivilegeLevel.RequestAccess])(
    "refuses a %s and changes nothing",
    async (privilegeLevel) => {
      signInAs(privilegeLevel);

      const response = await patch({ isPrimary: true });

      expect(response.status).toBe(403);
      expect(prismaMock.electionDate.update).not.toHaveBeenCalled();
    },
  );

  it("marks the date as a primary for an Admin and records who did it", async () => {
    const response = await patch({ isPrimary: true });

    expect(response.status).toBe(200);
    expect(prismaMock.electionDate.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { isPrimary: true },
    });
    const json = await parseJsonResponse<{ isPrimary: boolean }>(response);
    expect(json.isPrimary).toBe(true);
    expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
      expectAuditLogCreate({
        action: "ELECTION_DATE_UPDATED",
        entityType: "ElectionDate",
        entityId: "9",
        beforeValue: { id: 9, date, isPrimary: false },
        afterValue: { id: 9, date, isPrimary: true },
      }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/petitions");
  });

  it("returns 404 for a date that no longer exists", async () => {
    prismaMock.electionDate.findUnique.mockResolvedValue(null);

    const response = await patch({ isPrimary: true });

    expect(response.status).toBe(404);
    expect(prismaMock.electionDate.update).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ isPrimary: "yes" }]])(
    "returns 422 for the body %j",
    async (body) => {
      const response = await patch(body);

      expect(response.status).toBe(422);
      expect(prismaMock.electionDate.update).not.toHaveBeenCalled();
    },
  );

  it("returns 400 for an id that isn't a number", async () => {
    const response = await patch({ isPrimary: true }, "abc");

    expect(response.status).toBe(400);
    const json = await parseJsonResponse<ErrorResponseBody>(response);
    expect(json.error).toBe("Invalid ID");
  });
});
