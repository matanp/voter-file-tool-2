import { PrivilegeLevel } from "@prisma/client";
import ElectionConfigPage from "~/app/admin/election-config/page";
import { getAdminPageAccess } from "~/lib/getAdminPageAccess";
import { prismaMock } from "../../../utils/mocks";

jest.mock("~/lib/getAdminPageAccess", () => ({
  getAdminPageAccess: jest.fn(),
}));
jest.mock("~/app/admin/election-config/ElectionConfigTab", () => ({
  ElectionConfigTab: () => null,
}));

it("lists election dates oldest first", async () => {
  jest.mocked(getAdminPageAccess).mockResolvedValue({
    ok: true,
    userId: "admin-1",
    privilegeLevel: PrivilegeLevel.Admin,
  } as never);
  prismaMock.electionDate.findMany.mockResolvedValue([]);
  prismaMock.officeName.findMany.mockResolvedValue([]);

  await ElectionConfigPage();

  expect(prismaMock.electionDate.findMany).toHaveBeenCalledWith({
    orderBy: { date: "asc" },
  });
});
