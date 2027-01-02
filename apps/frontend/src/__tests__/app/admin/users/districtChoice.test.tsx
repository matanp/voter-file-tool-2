import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import { InviteManagement } from "~/app/admin/users/InviteManagement";
import { UsersClient } from "~/app/admin/users/UsersClient";
import { mockJsonResponse } from "../../../utils/testUtils";

const mockToast = jest.fn();
// It loads as an ES module, which Jest can't run.
jest.mock("next-auth/react", () => ({ useSession: jest.fn() }));
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

const jurisdictionMeta = {
  cityTowns: ["BRIGHTON", "ROCHESTER"],
  legDistrictsByCity: { BRIGHTON: [], ROCHESTER: [17, 25] },
};

type Grant = { cityTown: string; legDistrict?: number };

type FetchArgs = [url: string, init?: RequestInit];
const fetchMock = jest.fn();

function postedBodies<Body>(url: string): Body[] {
  return (fetchMock.mock.calls as FetchArgs[])
    .filter(([calledUrl, init]) => calledUrl === url && init?.method === "POST")
    .map(([, init]) => JSON.parse(String(init?.body)) as Body);
}

const originalFetch = globalThis.fetch;
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation((...[url, init]: FetchArgs) => {
    if (init?.method !== "POST") {
      return Promise.resolve(mockJsonResponse({ invites: [] }));
    }
    const body = JSON.parse(String(init.body)) as Partial<Grant>;
    return Promise.resolve(
      mockJsonResponse(
        url === "/api/admin/jurisdictions"
          ? {
              success: true,
              jurisdiction: {
                id: "jurisdiction-1",
                userId: "leader-1",
                cityTown: body.cityTown,
                legDistrict: body.legDistrict ?? null,
                createdAt: "2026-01-01T00:00:00.000Z",
              },
            }
          : {
              invite: { id: "invite-1" },
              emailState: { status: "SENT", errorMessage: null },
            },
      ),
    );
  });
  globalThis.fetch = fetchMock;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const cityPicker = () => screen.getByRole("combobox", { name: "City or town" });
const districtPicker = () =>
  screen.getByRole("combobox", { name: "Legislative district" });
const addButton = () => screen.getByRole("button", { name: "Add" });

async function pick(picker: HTMLElement, option: string) {
  await userEvent.click(picker);
  await userEvent.click(await screen.findByRole("option", { name: option }));
}

async function openUsersForm() {
  render(
    <UsersClient
      users={[
        {
          id: "leader-1",
          name: "Lee Leader",
          email: "lee@example.test",
          privilegeLevel: PrivilegeLevel.Leader,
          hasAccess: true,
          jurisdictions: [],
        },
      ]}
      currentUserId="admin-1"
      activeTermId="term-1"
      jurisdictionMeta={jurisdictionMeta}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Manage" }));
}

async function addAndReadUsersGrant(): Promise<Grant[]> {
  await userEvent.click(addButton());
  await screen.findByText(/— assigned/);
  return postedBodies<Grant>("/api/admin/jurisdictions");
}

async function openInviteForm() {
  render(
    <InviteManagement
      terms={[{ id: "term-1", label: "2026-2028", isActive: true }]}
      jurisdictionMeta={jurisdictionMeta}
      activeTermId="term-1"
    />,
  );
  await screen.findByText("No invites found");
  await userEvent.type(
    screen.getByLabelText("Email Address"),
    "lee@example.test",
  );
  // The privilege and expiry selects have no accessible name, so find it by its text.
  const privilegeSelect = screen
    .getAllByRole("combobox")
    .find((select) => select.textContent === "Read Access");
  if (!privilegeSelect) throw new Error("No privilege select");
  await userEvent.click(privilegeSelect);
  await userEvent.click(await screen.findByRole("option", { name: "Leader" }));
}

async function addAndReadInviteGrants(): Promise<Grant[]> {
  await userEvent.click(addButton());
  await userEvent.click(screen.getByRole("button", { name: "Create Invite" }));
  const invites = () =>
    postedBodies<{ jurisdictions: Grant[] }>("/api/admin/invites");
  await waitFor(() => expect(invites()).toHaveLength(1));
  return invites().flatMap((invite) => invite.jurisdictions);
}

describe.each([
  {
    form: "Users",
    open: openUsersForm,
    addAndReadGrants: addAndReadUsersGrant,
  },
  {
    form: "Invite",
    open: openInviteForm,
    addAndReadGrants: addAndReadInviteGrants,
  },
])("district choice in the $form form", ({ open, addAndReadGrants }) => {
  beforeEach(open);

  function expectDistrictNeeded() {
    expect(districtPicker()).toHaveTextContent("Select district");
    expect(addButton()).toBeDisabled();
    expect(addButton()).toHaveAccessibleDescription(/Pick a district to add/);
  }

  it("disables Add, and says why, while a town has no district picked", async () => {
    expect(addButton()).toBeDisabled();
    await pick(cityPicker(), "ROCHESTER");
    expectDistrictNeeded();
  });

  it("still grants the district when it is picked twice", async () => {
    await pick(cityPicker(), "ROCHESTER");
    await pick(districtPicker(), "17");
    await pick(districtPicker(), "17");
    expect(districtPicker()).toHaveTextContent("17");
    expect(await addAndReadGrants()).toMatchObject([
      { cityTown: "ROCHESTER", legDistrict: 17 },
    ]);
  });

  it("keeps the district when the same town is picked again", async () => {
    await pick(cityPicker(), "ROCHESTER");
    await pick(districtPicker(), "17");
    await pick(cityPicker(), "ROCHESTER");
    expect(districtPicker()).toHaveTextContent("17");
  });

  it("clears the town, and the district with it", async () => {
    await pick(cityPicker(), "ROCHESTER");
    await pick(districtPicker(), "17");
    await userEvent.click(
      screen.getByRole("button", { name: "Clear city or town" }),
    );
    expect(cityPicker()).toHaveTextContent("Select city");
    expect(
      screen.queryByRole("combobox", { name: "Legislative district" }),
    ).not.toBeInTheDocument();
    expect(addButton()).toBeDisabled();
  });

  it("grants only the picked district", async () => {
    await pick(cityPicker(), "ROCHESTER");
    await pick(districtPicker(), "17");
    expect(await addAndReadGrants()).toMatchObject([
      { cityTown: "ROCHESTER", legDistrict: 17 },
    ]);
  });

  it("offers only All districts in a town with none", async () => {
    await pick(cityPicker(), "BRIGHTON");
    await userEvent.click(districtPicker());
    expect(
      (await screen.findAllByRole("option")).map((o) => o.textContent),
    ).toEqual(["All districts"]);
  });

  it("grants the whole town when All districts is picked", async () => {
    await pick(cityPicker(), "ROCHESTER");
    await pick(districtPicker(), "All districts");
    expect(districtPicker()).toHaveTextContent("All districts");
    const grants = await addAndReadGrants();
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ cityTown: "ROCHESTER" });
    expect(grants[0]).not.toHaveProperty("legDistrict");
  });

  it.each(["17", "All districts"])(
    "clears a picked %s when the town changes",
    async (district) => {
      await pick(cityPicker(), "ROCHESTER");
      await pick(districtPicker(), district);
      await pick(cityPicker(), "BRIGHTON");
      expectDistrictNeeded();
    },
  );
});
