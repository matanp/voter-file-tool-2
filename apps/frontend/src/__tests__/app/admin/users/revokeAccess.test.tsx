import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { UsersManagementClient } from "~/app/admin/users/UsersManagementClient";
import { mockJsonResponse } from "../../../utils/testUtils";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => {
  const router = { refresh: () => mockRefresh() as unknown };
  return { useRouter: () => router };
});
const mockToast = jest.fn();
// It loads as an ES module, which Jest can't run.
jest.mock("next-auth/react", () => ({ useSession: jest.fn() }));
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

const fetchMock = jest.fn();
const originalFetch = globalThis.fetch;
beforeEach(() => {
  mockRefresh.mockReset();
  mockToast.mockReset();
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const person = (id: string, privilegeLevel: PrivilegeLevel) => ({
  id,
  name: id,
  email: `${id}@example.test`,
  privilegeLevel,
  hasAccess: true,
  jurisdictions: [],
});

function openAs(actingPrivilege: PrivilegeLevel) {
  render(
    <GlobalContext.Provider
      value={{ actingPrivilege, setActingPrivilege: jest.fn() }}
    >
      <UsersManagementClient
        areaLink={null}
        currentUserId="me"
        activeTermId="term-1"
        users={[
          person("me", actingPrivilege),
          person("ann", PrivilegeLevel.Admin),
          person("lee", PrivilegeLevel.Leader),
        ]}
        jurisdictionMeta={{ cityTowns: [], legDistrictsByCity: {} }}
        terms={[]}
      />
    </GlobalContext.Provider>,
  );
}

const revokeButtons = () =>
  screen
    .getAllByRole("button", { name: /^Revoke access for/ })
    .map((button) => button.getAttribute("aria-label"));

async function revokeLee() {
  await userEvent.click(
    screen.getByRole("button", { name: "Revoke access for lee" }),
  );
  await userEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Revoke access",
    }),
  );
}

it("offers Admins only to a Developer, and never your own row", () => {
  openAs(PrivilegeLevel.Admin);
  expect(revokeButtons()).toEqual(["Revoke access for lee"]);
  expect(screen.getByRole("row", { name: /ann@/ })).toHaveTextContent(
    "Only a Developer can revoke this",
  );
});

it("lets a Developer revoke an Admin", () => {
  openAs(PrivilegeLevel.Developer);
  expect(revokeButtons()).toEqual([
    "Revoke access for ann",
    "Revoke access for lee",
  ]);
});

it("asks first, then revokes and shows the row with no access", async () => {
  fetchMock.mockResolvedValue(mockJsonResponse({ openInvitesSent: [] }));
  openAs(PrivilegeLevel.Admin);
  await userEvent.click(
    screen.getByRole("button", { name: "Revoke access for lee" }),
  );
  expect(fetchMock).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(fetchMock).not.toHaveBeenCalled();

  await revokeLee();

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/admin/users/lee/access",
    expect.objectContaining({ method: "DELETE" }),
  );
  const row = screen.getByRole("row", { name: /lee@/ });
  expect(row).toHaveTextContent("No access");
  expect(within(row).queryByRole("button")).not.toBeInTheDocument();
  expect(mockRefresh).toHaveBeenCalled();
});

it("lists the open invites they sent, and leads to the invites", async () => {
  fetchMock.mockResolvedValueOnce(
    mockJsonResponse({
      openInvitesSent: [
        {
          id: "i-1",
          email: "friend@example.test",
          privilegeLevel: PrivilegeLevel.Admin,
        },
      ],
    }),
  );
  fetchMock.mockResolvedValue(mockJsonResponse({ invites: [] }));
  openAs(PrivilegeLevel.Admin);
  await revokeLee();

  expect(
    await screen.findByText("friend@example.test (Admin)"),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Go to invites" }));
  expect(await screen.findByText("Invites (0)")).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("keeps the row and the dialog when the revoke fails", async () => {
  fetchMock.mockResolvedValue(
    mockJsonResponse({ error: "This person already has no access" }, { status: 409 }),
  );
  openAs(PrivilegeLevel.Admin);
  await revokeLee();

  await waitFor(() =>
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Couldn't revoke access",
        description: "This person already has no access",
      }),
    ),
  );
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});
