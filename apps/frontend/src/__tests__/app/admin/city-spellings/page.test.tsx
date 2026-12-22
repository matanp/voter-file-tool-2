import type React from "react";
import { PrivilegeLevel } from "@prisma/client";
import CitySpellingsPage from "~/app/admin/city-spellings/page";
import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import type * as UtilsModule from "~/lib/utils";
import { hasPrivilegeFor } from "~/lib/utils";
import { mockAuthSession, prismaMock } from "../../../utils/mocks";
import { createMockSession } from "../../../utils/testUtils";

jest.mock("~/app/admin/city-spellings/CitySpellings", () => ({
  CitySpellings: () => null,
}));

describe("CitySpellingsPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(hasPrivilegeFor)
      .mockImplementation(
        jest.requireActual<typeof UtilsModule>("~/lib/utils").hasPrivilegeFor,
      );
  });

  it.each([
    ["a signed-out visitor", null],
    ["a Leader", PrivilegeLevel.Leader],
    ["a ReadAccess user", PrivilegeLevel.ReadAccess],
  ])("denies %s without counting voters", async (_who, privilegeLevel) => {
    mockAuthSession(
      privilegeLevel &&
        createMockSession({ user: { id: "user-1", privilegeLevel } }),
    );

    const element = (await CitySpellingsPage()) as React.ReactElement;

    expect(element.type).toBe(AdminPageAccessDenied);
    expect(prismaMock.voterRecord.groupBy).not.toHaveBeenCalled();
  });
});
