import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import { ScopedReportForm } from "~/components/reports/ScopedReportForm";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { mockRealPrivilegeHierarchy } from "../../utils/mocks";

jest.mock("~/components/providers/GlobalContext", () => ({
  GlobalContext: React.createContext({
    actingPrivilege: "ReadAccess",
    setActingPrivilege: () => undefined,
  }),
}));

const mutateMock = jest.fn().mockResolvedValue(undefined);
jest.mock("~/hooks/useApiMutation", () => ({
  useApiMutation: () => ({ mutate: mutateMock, loading: false }),
}));

const committee = (id: number, legDistrict: number) => ({
  id,
  cityTown: "ROCHESTER",
  legDistrict,
  electionDistrict: 1,
  termId: "term-1",
  ltedWeight: null,
});

it("reports on the whole town once the district is cleared", async () => {
  mockRealPrivilegeHierarchy();
  const user = userEvent.setup();
  render(
    <GlobalContext.Provider
      value={{
        actingPrivilege: PrivilegeLevel.Admin,
        setActingPrivilege: jest.fn(),
      }}
    >
      <ScopedReportForm
        type="signInSheet"
        committeeLists={[committee(1, 17), committee(2, 22)]}
        leaderAssignments={[]}
        userPrivilegeLevel={PrivilegeLevel.Admin}
        initialScope={{ cityTown: "ROCHESTER", legDistrict: 17 }}
        onQueued={jest.fn()}
        onCancel={jest.fn()}
      />
    </GlobalContext.Provider>,
  );

  await user.click(
    screen.getByRole("button", { name: "Clear Legislative District" }),
  );
  await user.click(screen.getByRole("button", { name: /^Generate/ }));

  await waitFor(() => expect(mutateMock).toHaveBeenCalledTimes(1));
  const [payload] = mutateMock.mock.calls[0] as [Record<string, unknown>];
  expect(payload).toMatchObject({ cityTown: "ROCHESTER" });
  expect(payload).not.toHaveProperty("legDistrict");
});
