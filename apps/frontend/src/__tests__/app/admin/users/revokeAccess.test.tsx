import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { parseAreaLink } from "~/app/admin/users/areaLink";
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

const jurisdictionMeta = {
  cityTowns: ["GREECE"],
  legDistrictsByCity: { GREECE: [50] },
};

function openAs(actingPrivilege: PrivilegeLevel, query = "") {
  render(
    <GlobalContext.Provider
      value={{ actingPrivilege, setActingPrivilege: jest.fn() }}
    >
      <UsersManagementClient
        areaLink={parseAreaLink(new URLSearchParams(query), jurisdictionMeta)}
        currentUserId="me"
        activeTermId="term-1"
        users={[
          person("me", actingPrivilege),
          person("ann", PrivilegeLevel.Admin),
          person("lee", PrivilegeLevel.Leader),
        ]}
        jurisdictionMeta={jurisdictionMeta}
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

it("stops saying an area was assigned once that Leader is revoked", async () => {
  fetchMock.mockResolvedValueOnce(
    mockJsonResponse({
      success: true,
      jurisdiction: {
        id: "j-1",
        userId: "lee",
        cityTown: "GREECE",
        legDistrict: 50,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    }),
  );
  openAs(PrivilegeLevel.Admin, "town=GREECE&ld=50");
  await userEvent.click(screen.getByRole("button", { name: "Manage" }));
  await userEvent.click(screen.getByRole("button", { name: "Add" }));
  await screen.findByRole("region", { name: "Leader assigned" });

  fetchMock.mockResolvedValue(mockJsonResponse({ openInvitesSent: [] }));
  await revokeLee();

  await waitFor(() =>
    expect(
      screen.queryByRole("region", { name: "Leader assigned" }),
    ).not.toBeInTheDocument(),
  );
  expect(
    screen.getByText("Assign a Leader to GREECE — LD 50"),
  ).toBeInTheDocument();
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
