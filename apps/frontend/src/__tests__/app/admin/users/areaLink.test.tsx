import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import { parseAreaLink } from "~/app/admin/users/areaLink";
import { UsersManagementClient } from "~/app/admin/users/UsersManagementClient";
import { mockJsonResponse } from "../../../utils/testUtils";

jest.mock("~/components/ui/use-toast", () => {
  const toast = jest.fn();
  return { useToast: () => ({ toast }) };
});

const jurisdictionMeta = {
  cityTowns: ["GREECE", "ROCHESTER"],
  legDistrictsByCity: { GREECE: [50], ROCHESTER: [17, 25] },
};

const parse = (query: string) =>
  parseAreaLink(new URLSearchParams(query), jurisdictionMeta);

type FetchArgs = [url: string, init?: RequestInit];
const fetchMock = jest.fn();
const originalFetch = globalThis.fetch;
let invites: unknown[] = [];

const posts = () =>
  (fetchMock.mock.calls as FetchArgs[])
    .filter(([, init]) => init?.method === "POST")
    .map(([url, init]) => ({
      url,
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    }));

beforeEach(() => {
  invites = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation((...[url, init]: FetchArgs) => {
    if (init?.method !== "POST") {
      return Promise.resolve(mockJsonResponse({ invites }));
    }
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    return Promise.resolve(
      mockJsonResponse(
        url === "/api/admin/jurisdictions"
          ? {
              success: true,
              jurisdiction: {
                id: "jurisdiction-1",
                userId: body.userId,
                cityTown: body.cityTown,
                legDistrict: body.legDistrict ?? null,
                createdAt: "2026-01-01T00:00:00.000Z",
              },
            }
          : { success: true, invite: { id: "invite-1" } },
      ),
    );
  });
  globalThis.fetch = fetchMock;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const leader = (id: string, name: string) => ({
  id,
  name,
  email: `${id}@example.test`,
  privilegeLevel: PrivilegeLevel.Leader,
  jurisdictions: [],
});

function openPage(query: string, users = [leader("leader-1", "Lee Leader")]) {
  render(
    <UsersManagementClient
      areaLink={parse(query)}
      activeTermId="term-1"
      users={users}
      jurisdictionMeta={jurisdictionMeta}
      terms={[{ id: "term-1", label: "2026-2028", isActive: true }]}
    />,
  );
}

const click = (name: string | RegExp) =>
  userEvent.click(screen.getByRole("button", { name }));
const cityPicker = () => screen.getByRole("combobox", { name: "City or town" });
const districtPicker = () =>
  screen.getByRole("combobox", { name: "Legislative district" });

async function pick(picker: HTMLElement, option: string) {
  await userEvent.click(picker);
  await userEvent.click(await screen.findByRole("option", { name: option }));
}

async function openInviteForm() {
  await click("Invite a new Leader");
  await userEvent.type(
    await screen.findByLabelText("Email Address"),
    "new@example.test",
  );
}

describe("parseAreaLink", () => {
  it("reads a town and one of its districts", () => {
    expect(parse("town=ROCHESTER&ld=17")).toEqual({
      area: { cityTown: "ROCHESTER", legDistrict: 17 },
      problem: null,
      showOpenInvites: false,
    });
  });

  it("is null when the URL names no area", () => {
    expect(parse("")).toBeNull();
    expect(parse("invites=open&qa_agent=1")).toBeNull();
  });

  it.each(["town=NOWHERE&ld=17", "town=constructor&ld=17", "ld=17"])(
    "fills in nothing for %s, and says why",
    (query) => {
      const link = parse(query);
      expect(link?.area).toBeNull();
      expect(link?.problem).toMatch(/nothing is filled in/);
    },
  );

  it.each(["", "&ld=", "&ld=all", "&ld=50", "&ld=abc", "&ld=-17", "&ld=17.5"])(
    "asks for the district when the link is town=ROCHESTER%s",
    (ld) => {
      const link = parse(`town=ROCHESTER${ld}`);
      expect(link?.area).toEqual({ cityTown: "ROCHESTER", legDistrict: null });
      expect(link?.problem).toMatch(/Pick one in the form/);
    },
  );
});

describe("the Users page opened for an area", () => {
  it("assigns an existing Leader without picking the area again", async () => {
    openPage("town=ROCHESTER&ld=17");
    expect(
      screen.getByText("Assign a Leader to ROCHESTER — LD 17"),
    ).toBeInTheDocument();
    await click("Manage");
    expect(posts()).toEqual([]);

    await click("Add");
    const back = await screen.findByRole("link", { name: /Back to the map/ });
    expect(back).toHaveAttribute("href", "/committees?view=map&town=ROCHESTER");
    expect(posts()).toEqual([
      {
        url: "/api/admin/jurisdictions",
        body: {
          userId: "leader-1",
          cityTown: "ROCHESTER",
          legDistrict: 17,
          termId: "term-1",
        },
      },
    ]);

    // The area has been given out, so the form no longer offers it.
    await click("Hide");
    await click("Manage");
    expect(cityPicker()).toHaveTextContent("Select city");
  });

  it("keeps offering the area after a different one is given out", async () => {
    openPage("town=ROCHESTER&ld=17");
    await click("Manage");
    await pick(cityPicker(), "GREECE");
    await pick(districtPicker(), "50");
    await click("Add");
    await screen.findByRole("region", { name: "Leader assigned" });
    expect(
      screen.getByText("Assign a Leader to ROCHESTER — LD 17"),
    ).toBeInTheDocument();
    expect(cityPicker()).toHaveTextContent("ROCHESTER");
    expect(districtPicker()).toHaveTextContent("17");

    await openInviteForm();
    await click("Remove");
    await pick(cityPicker(), "GREECE");
    await pick(districtPicker(), "50");
    await click("Add");
    await click("Create Invite");
    expect(
      await screen.findByRole("region", { name: "Leader invited" }),
    ).toHaveFocus();
    expect(
      screen.getByText("Assign a Leader to ROCHESTER — LD 17"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
  });

  it("offers the area again when the assignment is removed", async () => {
    openPage("town=ROCHESTER&ld=17");
    await click("Manage");
    await click("Add");
    await screen.findByRole("region", { name: "Leader assigned" });
    await click("Remove");
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Remove",
      }),
    );
    expect(
      await screen.findByText("Assign a Leader to ROCHESTER — LD 17"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Leader assigned" }),
    ).not.toBeInTheDocument();
    expect(cityPicker()).toHaveTextContent("ROCHESTER");
    expect(districtPicker()).toHaveTextContent("17");
  });

  it("doesn't fill in a form opened for someone else while a save was running", async () => {
    openPage("town=ROCHESTER&ld=17", [
      leader("leader-1", "Lee Leader"),
      leader("leader-2", "Mo Leader"),
    ]);
    const manage = (name: RegExp) =>
      userEvent.click(
        within(screen.getByRole("row", { name })).getByRole("button", {
          name: "Manage",
        }),
      );
    await manage(/Lee Leader/);
    await pick(cityPicker(), "GREECE");
    await pick(districtPicker(), "50");

    let finishSave: () => void = () => undefined;
    const respond = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementationOnce(async (...args: FetchArgs) => {
      await new Promise<void>((resolve) => (finishSave = resolve));
      return respond(...args) as unknown;
    });
    await click("Add");
    await manage(/Mo Leader/);
    await pick(cityPicker(), "GREECE");
    finishSave();
    await screen.findByRole("region", { name: "Leader assigned" });

    expect(cityPicker()).toHaveTextContent("GREECE");
    expect(districtPicker()).toHaveTextContent("Select district");
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
  });

  describe("when the area's invite is deleted", () => {
    beforeEach(async () => {
      jest.spyOn(window, "confirm").mockReturnValue(true);
      openPage("town=ROCHESTER&ld=17");
      await openInviteForm();
      invites = [
        {
          id: "invite-1",
          email: "new@example.test",
          token: "token",
          privilegeLevel: "Leader",
          customMessage: null,
          expiresAt: "2999-01-01T00:00:00.000Z",
          createdAt: "2026-01-01T00:00:00.000Z",
          usedAt: null,
          jurisdictions: [],
        },
      ];
      await click("Create Invite");
      await screen.findByRole("region", { name: "Leader invited" });
      await userEvent.type(
        screen.getByLabelText("Email Address"),
        "right@example.test",
      );
    });
    afterEach(() => jest.mocked(window.confirm).mockRestore());

    async function deleteInvite() {
      await userEvent.click(await screen.findByTitle("Delete invite"));
      await screen.findByText("Assign a Leader to ROCHESTER — LD 17");
      expect(
        screen.queryByRole("region", { name: "Leader invited" }),
      ).not.toBeInTheDocument();
    }

    it("offers the area again and keeps the email typed since", async () => {
      await deleteInvite();
      await click("Create Invite");
      await waitFor(() => expect(posts()).toHaveLength(2));
      expect(posts()[1]?.body).toMatchObject({
        email: "right@example.test",
        privilegeLevel: "Leader",
        jurisdictions: [
          { cityTown: "ROCHESTER", legDistrict: 17, termId: "term-1" },
        ],
      });
    });

    it("leaves a draft for another role alone", async () => {
      // The privilege select has no accessible name, so find it by its text.
      const privilegeSelect = screen
        .getAllByRole("combobox")
        .find((select) => select.textContent === "Read Access");
      if (!privilegeSelect) throw new Error("No privilege select");
      await pick(privilegeSelect, "Admin");
      await deleteInvite();
      expect(privilegeSelect).toHaveTextContent("Admin");
      expect(screen.queryByText("Jurisdiction scope")).not.toBeInTheDocument();
    });

    it("leaves a Leader draft for another area alone", async () => {
      const privilegeSelect = screen
        .getAllByRole("combobox")
        .find((select) => select.textContent === "Read Access");
      if (!privilegeSelect) throw new Error("No privilege select");
      await pick(privilegeSelect, "Leader");
      await pick(cityPicker(), "GREECE");
      await pick(districtPicker(), "50");
      await click("Add");
      await deleteInvite();
      await click("Create Invite");
      await waitFor(() => expect(posts()).toHaveLength(2));
      expect(posts()[1]?.body.jurisdictions).toEqual([
        { cityTown: "GREECE", legDistrict: 50, termId: "term-1" },
      ]);
    });
  });

  it("invites a new Leader without picking the area again", async () => {
    openPage("town=ROCHESTER&ld=17");
    await openInviteForm();
    expect(posts()).toEqual([]);

    await click("Create Invite");
    expect(
      await screen.findByRole("link", { name: /Back to the map/ }),
    ).toHaveAttribute("href", "/committees?view=map&town=ROCHESTER");
    expect(
      screen.getByRole("region", { name: "Leader invited" }),
    ).toHaveFocus();
    expect(posts()).toMatchObject([
      {
        url: "/api/admin/invites",
        body: {
          email: "new@example.test",
          privilegeLevel: "Leader",
          jurisdictions: [
            { cityTown: "ROCHESTER", legDistrict: 17, termId: "term-1" },
          ],
        },
      },
    ]);
    expect(screen.queryByText("Jurisdiction scope")).not.toBeInTheDocument();
  });

  it.each(["town=ROCHESTER", "town=ROCHESTER&ld=50", "town=ROCHESTER&ld=all"])(
    "can't save %s in either form until a district is picked",
    async (query) => {
      openPage(query);
      await click("Manage");
      expect(cityPicker()).toHaveTextContent("ROCHESTER");
      expect(districtPicker()).toHaveTextContent("Select district");
      expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();

      await openInviteForm();
      expect(cityPicker()).toHaveTextContent("ROCHESTER");
      expect(districtPicker()).toHaveTextContent("Select district");
      expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Create Invite" }),
      ).toBeDisabled();
    },
  );

  it("leaves both forms blank for an unknown town", async () => {
    openPage("town=NOWHERE&ld=17");
    expect(screen.getByRole("alert")).toHaveTextContent("NOWHERE");
    await click("Manage");
    expect(cityPicker()).toHaveTextContent("Select city");
    await userEvent.click(
      screen.getByRole("tab", { name: "Invite New Users" }),
    );
    await screen.findByText("No invites found");
    expect(screen.queryByText("Jurisdiction scope")).not.toBeInTheDocument();
  });

  it("is the ordinary page when the URL names no area", async () => {
    openPage("");
    expect(screen.queryByText(/Assign a Leader/)).not.toBeInTheDocument();
    await click("Manage");
    expect(cityPicker()).toHaveTextContent("Select city");
  });
});

describe("the open invites for an area", () => {
  const invite = (
    email: string,
    legDistrict: number | null,
    overrides: Record<string, unknown> = {},
  ) => ({
    id: email,
    email,
    token: email,
    privilegeLevel: "Leader",
    customMessage: null,
    expiresAt: "2999-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    usedAt: null,
    jurisdictions: [
      {
        id: `${email}-j`,
        cityTown: "ROCHESTER",
        legDistrict,
        termId: "term-1",
        term: { label: "2026-2028" },
      },
    ],
    ...overrides,
  });

  it("lists only open Leader invites that cover it, and can show the rest", async () => {
    invites = [
      invite("same-district@example.test", 17),
      invite("whole-town@example.test", null),
      invite("other-district@example.test", 25),
      invite("used@example.test", 17, { usedAt: "2026-01-02T00:00:00.000Z" }),
      invite("expired@example.test", 17, {
        expiresAt: "2020-01-01T00:00:00.000Z",
      }),
      invite("old-term@example.test", 17, {
        jurisdictions: [
          {
            id: "old",
            cityTown: "ROCHESTER",
            legDistrict: 17,
            termId: "term-0",
            term: { label: "2024-2026" },
          },
        ],
      }),
    ];
    openPage("town=ROCHESTER&ld=17&invites=open");

    const list = await screen.findByText("Invites (2)");
    expect(screen.getByText("same-district@example.test")).toBeInTheDocument();
    expect(screen.getByText("whole-town@example.test")).toBeInTheDocument();
    expect(
      list.compareDocumentPosition(screen.getByText("Create New Invite")),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await click("Show all invites");
    expect(screen.getByText("Invites (6)")).toBeInTheDocument();
  });

  it.each([
    [
      "the server fails",
      () =>
        Promise.resolve(mockJsonResponse({ error: "down" }, { status: 500 })),
    ],
    ["the network fails", () => Promise.reject(new Error("offline"))],
  ])("doesn't claim there are none when %s", async (_why, respond) => {
    fetchMock.mockImplementationOnce(respond);
    invites = [invite("lee@example.test", 17)];
    openPage("town=ROCHESTER&ld=17&invites=open");
    await screen.findByText("Couldn't load invites.");
    expect(
      screen.queryByText(/No open Leader invites/),
    ).not.toBeInTheDocument();
    await click("Try again");
    expect(await screen.findByText("lee@example.test")).toBeInTheDocument();
  });

  it("says so when none is open any more", async () => {
    openPage("town=GREECE&ld=50&invites=open");
    await waitFor(() =>
      expect(
        screen.getByText(/No open Leader invites cover GREECE — LD 50/),
      ).toBeInTheDocument(),
    );
    const panel = within(screen.getByRole("tabpanel"));
    expect(panel.getByText("Invites (0)")).toBeInTheDocument();
  });
});
