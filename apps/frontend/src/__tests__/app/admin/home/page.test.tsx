import type React from "react";
import { PrivilegeLevel } from "@prisma/client";
import AdminPage from "~/app/admin/page";
import { AdminHome } from "~/app/admin/AdminHome";
import { loadAdminHome } from "~/app/admin/loadAdminHome";
import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import {
  mockAuthSession,
  mockRealPrivilegeHierarchy,
} from "../../../utils/mocks";
import { createMockSession } from "../../../utils/testUtils";

jest.mock("~/app/admin/AdminHome", () => ({ AdminHome: () => null }));
jest.mock("~/app/admin/loadAdminHome", () => ({ loadAdminHome: jest.fn() }));

async function renderAs(privilegeLevel: PrivilegeLevel | null) {
  mockAuthSession(
    privilegeLevel &&
      createMockSession({ user: { id: "user-1", privilegeLevel } }),
  );
  return (await AdminPage()) as React.ReactElement;
}

describe("AdminPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRealPrivilegeHierarchy();
  });

  it.each([
    ["a signed-out visitor", null],
    ["a Leader", PrivilegeLevel.Leader],
    ["a ReadAccess user", PrivilegeLevel.ReadAccess],
  ])("denies %s without loading anything", async (_who, privilegeLevel) => {
    expect((await renderAs(privilegeLevel)).type).toBe(AdminPageAccessDenied);
    expect(loadAdminHome).not.toHaveBeenCalled();
  });

  it("shows an Admin the home", async () => {
    expect((await renderAs(PrivilegeLevel.Admin)).type).toBe(AdminHome);
  });
});
