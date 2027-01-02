import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import { parseAreaLink, usersPageHref } from "~/app/admin/users/areaLink";
import { UsersManagementClient } from "~/app/admin/users/UsersManagementClient";
import type { UserWithJurisdictions } from "~/app/admin/users/page";
import { mockJsonResponse } from "../../../utils/testUtils";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => {
  const router = { refresh: () => mockRefresh() as unknown };
  return { useRouter: () => router };
});

// It loads as an ES module, which Jest can't run.
jest.mock("next-auth/react", () => ({ useSession: jest.fn() }));
jest.mock("~/components/ui/use-toast", () => {
  const toast = jest.fn();
  return { useToast: () => ({ toast }) };
});

const jurisdictionMeta = {
  cityTowns: ["GREECE", "ROCHESTER", "WHEATLAND"],
  legDistrictsByCity: { GREECE: [50], ROCHESTER: [17, 25], WHEATLAND: [] },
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

const scrollIntoView = jest.fn();
const originalScrollIntoView = Object.getOwnPropertyDescriptor(
  Element.prototype,
  "scrollIntoView",
);

/** Holds the next request until the returned function is called. */
function holdNextRequest(respond = fetchMock.getMockImplementation()!) {
  let finish: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (finish = resolve));
  fetchMock.mockImplementationOnce(async (...args: FetchArgs) => {
    await held;
    return respond(...args) as unknown;
  });
  return () => finish();
}

beforeEach(() => {
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
  invites = [];
  fetchMock.mockReset();
  mockRefresh.mockReset();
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
          : {
              success: true,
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
  if (originalScrollIntoView) {
    Object.defineProperty(
      Element.prototype,
      "scrollIntoView",
      originalScrollIntoView,
    );
  } else {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  }
});

const leader = (id: string, name: string): UserWithJurisdictions => ({
  id,
  name,
  email: `${id}@example.test`,
  privilegeLevel: PrivilegeLevel.Leader,
  hasAccess: true,
  jurisdictions: [],
});

function usersPage(query: string, users: UserWithJurisdictions[]) {
  return (
    <UsersManagementClient
      areaLink={parse(query)}
      currentUserId="admin-1"
      activeTermId="term-1"
      users={users}
      jurisdictionMeta={jurisdictionMeta}
      terms={[{ id: "term-1", label: "2026-2028", isActive: true }]}
    />
  );
}

const openPage = (query: string, users = [leader("leader-1", "Lee Leader")]) =>
  render(usersPage(query, users));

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

  it.each([true, false])("reads what usersPageHref writes, open invites: %s", (openInvites) => {
    const area = { cityTown: "ROCHESTER", legDistrict: 17 };
    const [path, query] = usersPageHref(area, { openInvites }).split("?");
    expect(path).toBe("/admin/users");
    expect(parse(query ?? "")).toEqual({ area, problem: null, showOpenInvites: openInvites });
  });

  it("asks for “All districts” in a town without districts", () => {
    const [, query] = usersPageHref({
      cityTown: "WHEATLAND",
      legDistrict: -1,
    }).split("?");
    expect(query).toBe("town=WHEATLAND");
    for (const link of [query, "town=WHEATLAND&ld=-1"]) {
      expect(parse(link ?? "")).toMatchObject({
        area: { cityTown: "WHEATLAND", legDistrict: null },
        problem: expect.stringContaining(
          "WHEATLAND has no legislative districts",
        ) as string,
      });
    }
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

it("offers the whole town when a link names no district", () => {
  // As from the map, for a town that has committees both with and without LDs.
  expect(parse("town=ROCHESTER")?.problem).toMatch(/or “All districts”/);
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
    expect(back).toHaveAttribute("href", "/committees?town=ROCHESTER&ld=17&view=map");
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
    });
    afterEach(() => jest.mocked(window.confirm).mockRestore());

    async function deleteInvite() {
      await userEvent.click(await screen.findByTitle("Delete invite"));
      await screen.findByText("Assign a Leader to ROCHESTER — LD 17");
      expect(
        screen.queryByRole("region", { name: "Leader invited" }),
      ).not.toBeInTheDocument();
    }

    const typeInto = (label: string, text: string) =>
      userEvent.type(screen.getByLabelText(label), text);
    const privilegeSelect = (shown: string) => {
      // The privilege select has no accessible name, so find it by its text.
      const select = screen
        .getAllByRole("combobox")
        .find((combobox) => combobox.textContent === shown);
      if (!select) throw new Error(`No privilege select showing ${shown}`);
      return select;
    };

    it("fills in an untouched form again", async () => {
      await deleteInvite();
      await typeInto("Email Address", "right@example.test");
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

    it.each(["Email Address", "Custom Message (Optional)"])(
      "doesn't make a draft with a typed %s a Leader's",
      async (label) => {
        await typeInto(label, "reader@example.test");
        await deleteInvite();
        expect(screen.getByLabelText(label)).toHaveValue("reader@example.test");
        expect(privilegeSelect("Read Access")).toBeInTheDocument();
        expect(
          screen.queryByText("Jurisdiction scope"),
        ).not.toBeInTheDocument();
      },
    );

    it("doesn't make a draft with a changed expiry a Leader's", async () => {
      await pick(screen.getByText("7 days").closest("button")!, "30 days");
      await deleteInvite();
      expect(privilegeSelect("Read Access")).toBeInTheDocument();
      expect(privilegeSelect("30 days")).toBeInTheDocument();
    });

    it("keeps Read Access when it was picked by hand", async () => {
      await pick(privilegeSelect("Read Access"), "Admin");
      await pick(privilegeSelect("Admin"), "Read Access");
      await deleteInvite();
      expect(privilegeSelect("Read Access")).toBeInTheDocument();
    });

    it("fills in the area and keeps the draft's text when a new Leader is chosen", async () => {
      await typeInto("Email Address", "right@example.test");
      await typeInto("Custom Message (Optional)", "Welcome");
      await deleteInvite();
      await click("Invite a new Leader");
      expect(screen.getByLabelText("Email Address")).toHaveFocus();
      await click("Create Invite");
      await waitFor(() => expect(posts()).toHaveLength(2));
      expect(posts()[1]?.body).toMatchObject({
        email: "right@example.test",
        customMessage: "Welcome",
        privilegeLevel: "Leader",
        jurisdictions: [
          { cityTown: "ROCHESTER", legDistrict: 17, termId: "term-1" },
        ],
      });
    });

    it("leaves a draft for another role alone", async () => {
      await pick(privilegeSelect("Read Access"), "Admin");
      await deleteInvite();
      expect(privilegeSelect("Admin")).toBeInTheDocument();
    });

    it("leaves an empty Leader draft alone", async () => {
      await pick(privilegeSelect("Read Access"), "Leader");
      await deleteInvite();
      expect(cityPicker()).toHaveTextContent("Select city");
      expect(
        screen.queryByRole("button", { name: "Remove" }),
      ).not.toBeInTheDocument();
    });

    it("leaves a Leader draft for another area alone", async () => {
      await pick(privilegeSelect("Read Access"), "Leader");
      await pick(cityPicker(), "GREECE");
      await deleteInvite();
      expect(cityPicker()).toHaveTextContent("GREECE");
      expect(
        screen.queryByRole("button", { name: "Remove" }),
      ).not.toBeInTheDocument();
    });
  });

  it("invites a new Leader without picking the area again", async () => {
    openPage("town=ROCHESTER&ld=17");
    await openInviteForm();
    expect(posts()).toEqual([]);

    await click("Create Invite");
    expect(
      await screen.findByRole("link", { name: /Back to the map/ }),
    ).toHaveAttribute("href", "/committees?town=ROCHESTER&ld=17&view=map");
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

describe("the way back to the map", () => {
  const backHref = async () =>
    (await screen.findByRole("link", { name: /Back to the map/ })).getAttribute(
      "href",
    );

  it("keeps the link's district when the Leader is given the whole town", async () => {
    openPage("town=ROCHESTER&ld=17");
    await click("Manage");
    await pick(districtPicker(), "All districts");
    await click("Add");
    expect(await backHref()).toBe("/committees?town=ROCHESTER&ld=17&view=map");
  });

  it("uses the district picked when the link had none", async () => {
    openPage("town=ROCHESTER");
    await click("Manage");
    await pick(districtPicker(), "25");
    await click("Add");
    expect(await backHref()).toBe("/committees?town=ROCHESTER&ld=25&view=map");
  });

  it("follows the saved area when it isn't the link's", async () => {
    openPage("town=ROCHESTER&ld=17");
    await click("Manage");
    await pick(cityPicker(), "GREECE");
    await pick(districtPicker(), "All districts");
    await click("Add");
    expect(await backHref()).toBe("/committees?town=GREECE&view=map");
  });
});

describe("areas as links to Committees", () => {
  const savedNote = () =>
    screen
      .getAllByRole("status")
      .find((status) => /Open in Committees/.test(status.textContent ?? ""));
  const noteLinks = () =>
    within(savedNote()!)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));

  const leaderWithAreas = {
    ...leader("leader-1", "Lee Leader"),
    jurisdictions: [
      { id: "one", cityTown: "ROCHESTER", legDistrict: 17 },
      { id: "all", cityTown: "GREECE", legDistrict: null },
    ].map((j) => ({ ...j, createdAt: "2026-01-01T00:00:00.000Z" })),
  };

  it("links a Leader's areas, with no district for a whole town", async () => {
    openPage("", [leaderWithAreas]);
    await click("Manage");
    expect(
      screen.getByRole("link", { name: "ROCHESTER — LD 17 in Committees" }),
    ).toHaveAttribute("href", "/committees?town=ROCHESTER&ld=17");
    expect(
      screen.getByRole("link", {
        name: "GREECE (all districts) in Committees",
      }),
    ).toHaveAttribute("href", "/committees?town=GREECE");
  });

  // jsdom has no layout, so this checks the class. Without it, the hidden text widens the page on a phone.
  it("keeps each link's hidden text inside the link", async () => {
    openPage("", [leaderWithAreas]);
    await click("Manage");
    const [hidden] = await screen.findAllByText("in Committees");
    expect(hidden?.parentElement).toHaveClass("relative");
  });

  it("links an invite's areas in the active term only", async () => {
    const area = (id: string, legDistrict: number, termId: string) => ({
      id,
      cityTown: "ROCHESTER",
      legDistrict,
      termId,
      term: { label: termId },
    });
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
        jurisdictions: [area("now", 17, "term-1"), area("old", 25, "term-0")],
      },
    ];
    openPage("");
    await userEvent.click(
      screen.getByRole("tab", { name: "Invite New Users" }),
    );
    expect(
      await screen.findByRole("link", {
        name: "ROCHESTER — LD 17 in Committees",
      }),
    ).toHaveAttribute("href", "/committees?town=ROCHESTER&ld=17");
    expect(screen.getByText(/ROCHESTER — LD 25/)).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /LD 25/ }),
    ).not.toBeInTheDocument();
  });

  it("offers the area just assigned beside the form, on an ordinary visit", async () => {
    openPage("", [leader("leader-1", "Lee Leader"), leader("leader-2", "Mo")]);
    const manage = (name: RegExp) =>
      userEvent.click(
        within(screen.getByRole("row", { name })).getByRole("button", {
          name: "Manage",
        }),
      );
    await manage(/^Lee Leader/);
    await pick(cityPicker(), "ROCHESTER");
    await pick(districtPicker(), "17");
    await click("Add");
    await waitFor(() =>
      expect(savedNote()).toHaveTextContent("Assigned to Lee Leader."),
    );
    expect(noteLinks()).toEqual(["/committees?town=ROCHESTER&ld=17"]);
    expect(
      screen.queryByRole("region", { name: "Leader assigned" }),
    ).not.toBeInTheDocument();

    await manage(/^Mo/);
    expect(savedNote()).toBeUndefined();
  });

  it("drops the note when the area is removed", async () => {
    openPage("");
    await click("Manage");
    await pick(cityPicker(), "GREECE");
    await pick(districtPicker(), "50");
    await click("Add");
    await waitFor(() => expect(savedNote()).toBeDefined());
    await click("Remove");
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Remove",
      }),
    );
    await waitFor(() => expect(savedNote()).toBeUndefined());
  });

  it("offers every area just invited to, until the next invite", async () => {
    openPage("");
    await userEvent.click(
      screen.getByRole("tab", { name: "Invite New Users" }),
    );
    const email = await screen.findByLabelText("Email Address");
    await userEvent.type(email, "new@example.test");
    const privilege = screen
      .getAllByRole("combobox")
      .find((select) => select.textContent === "Read Access")!;
    await pick(privilege, "Leader");
    await pick(cityPicker(), "ROCHESTER");
    await pick(districtPicker(), "17");
    await click("Add");
    await pick(cityPicker(), "GREECE");
    await pick(districtPicker(), "All districts");
    await click("Add");
    await click("Create Invite");
    await waitFor(() =>
      expect(savedNote()).toHaveTextContent("Invited new@example.test."),
    );
    expect(noteLinks()).toEqual([
      "/committees?town=ROCHESTER&ld=17",
      "/committees?town=GREECE",
    ]);

    await userEvent.type(email, "reader@example.test");
    await click("Create Invite");
    await waitFor(() => expect(savedNote()).toBeUndefined());
  });

  it("drops the note when the invite it names is deleted", async () => {
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(true);
    openPage("");
    await userEvent.click(
      screen.getByRole("tab", { name: "Invite New Users" }),
    );
    await userEvent.type(
      await screen.findByLabelText("Email Address"),
      "new@example.test",
    );
    const privilege = screen
      .getAllByRole("combobox")
      .find((select) => select.textContent === "Read Access")!;
    await pick(privilege, "Leader");
    await pick(cityPicker(), "ROCHESTER");
    await pick(districtPicker(), "17");
    await click("Add");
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
    await waitFor(() => expect(savedNote()).toBeDefined());

    await userEvent.click(await screen.findByTitle("Delete invite"));
    await waitFor(() => expect(savedNote()).toBeUndefined());
    confirm.mockRestore();
  });

  it("shows only the panel at the top when the page was opened for an area", async () => {
    openPage("town=ROCHESTER&ld=17");
    await click("Manage");
    await click("Add");
    await screen.findByRole("region", { name: "Leader assigned" });
    expect(screen.queryByText(/Open in Committees/)).not.toBeInTheDocument();
  });

  it("sends an Admin with no committees to where they are created", async () => {
    render(
      <UsersManagementClient
        areaLink={null}
        currentUserId="admin-1"
        activeTermId="term-1"
        users={[]}
        jurisdictionMeta={{ cityTowns: [], legDistrictsByCity: {} }}
        terms={[{ id: "term-1", label: "2026-2028", isActive: true }]}
      />,
    );
    await userEvent.click(
      screen.getByRole("tab", { name: "Invite New Users" }),
    );
    await screen.findByText("No invites found");
    const privilege = screen
      .getAllByRole("combobox")
      .find((select) => select.textContent === "Read Access")!;
    await pick(privilege, "Leader");
    expect(
      screen.getByRole("link", { name: /missing committees/i }),
    ).toHaveAttribute("href", "/admin/terms");
  });
});

describe("the area panel", () => {
  const withAreas = (
    id: string,
    name: string,
    areas: Array<[cityTown: string, legDistrict: number | null]>,
  ): UserWithJurisdictions => ({
    ...leader(id, name),
    jurisdictions: areas.map(([cityTown, legDistrict], i) => ({
      id: `${id}-${i}`,
      cityTown,
      legDistrict,
      createdAt: "2026-01-01T00:00:00.000Z",
    })),
  });
  const users = [
    withAreas("one", "Dee District", [
      ["ROCHESTER", 17],
      ["GREECE", 50],
    ]),
    withAreas("two", "Tay Town", [["ROCHESTER", null]]),
    withAreas("three", "Ola Other", [["ROCHESTER", 25]]),
    {
      ...withAreas("four", "Ada Admin", [["ROCHESTER", 17]]),
      privilegeLevel: PrivilegeLevel.Admin,
    },
  ];
  const named = () =>
    screen.queryAllByRole("listitem").map((item) => item.textContent);

  it("names the Leaders who already cover the area, whole towns included", () => {
    openPage("town=ROCHESTER&ld=17", users);
    expect(named()).toEqual([
      "Dee District: ROCHESTER — LD 17",
      "Tay Town: ROCHESTER (all districts)",
    ]);
    expect(
      screen.getByRole("button", { name: "Give it to an existing Leader" }),
    ).toBeEnabled();
  });

  it("names everyone in the town when the link has no district", () => {
    openPage("town=ROCHESTER", users);
    expect(named()).toHaveLength(3);
  });

  it("says nothing extra when nobody covers it", () => {
    openPage("town=GREECE&ld=50", [users[1]!, users[2]!]);
    expect(screen.queryByText(/Leaders already in/)).not.toBeInTheDocument();
    expect(named()).toEqual([]);
  });

  it.each(["", "&invites=open"])(
    "moves to each button's next step from town=ROCHESTER&ld=17%s, by mouse and keyboard",
    async (query) => {
      openPage(`town=ROCHESTER&ld=17${query}`);
      for (const press of ["mouse", "keyboard", "mouse"]) {
        const choose = async (name: string) => {
          scrollIntoView.mockClear();
          if (press === "mouse") return click(name);
          screen.getByRole("button", { name }).focus();
          await userEvent.keyboard("{Enter}");
        };
        await choose("Give it to an existing Leader");
        expect(screen.getByRole("region", { name: "Users" })).toHaveFocus();
        expect(scrollIntoView.mock.contexts).toEqual([
          screen.getByRole("row", { name: /^Lee Leader/ }),
        ]);

        await choose("Invite a new Leader");
        const email = screen.getByLabelText("Email Address");
        expect(email).toHaveFocus();
        // It scrolls again if the invite list above it was still loading.
        expect(new Set(scrollIntoView.mock.contexts)).toEqual(new Set([email]));
      }
    },
  );

  it.each([
    ["scrolls to the form again", false, 1],
    ["leaves the Admin alone if they moved on", true, 0],
  ])("%s once the list above it loads", async (_what, moveOn, scrolls) => {
    const finish = holdNextRequest();
    openPage("town=ROCHESTER&ld=17&invites=open");
    await click("Invite a new Leader");
    if (moveOn) await userEvent.tab();
    scrollIntoView.mockClear();
    finish();
    await screen.findByText("Invites (0)");
    expect(scrollIntoView).toHaveBeenCalledTimes(scrolls);
  });

  it("can't be focused by clicking the table", async () => {
    openPage("");
    const table = screen.getByRole("region", { name: "Users" });
    await userEvent.click(screen.getByText("Lee Leader"));
    expect(table).not.toHaveFocus();
  });

  it("can't be focused by clicking the table once focus has left it", async () => {
    openPage("town=ROCHESTER&ld=17");
    await click("Give it to an existing Leader");
    const table = screen.getByRole("region", { name: "Users" });
    expect(table).toHaveFocus();
    await userEvent.tab();
    await userEvent.click(screen.getByText("Lee Leader"));
    expect(table).not.toHaveFocus();
  });

  it("stops naming a Leader as soon as their assignment is removed", async () => {
    openPage("town=ROCHESTER&ld=17", [users[0]!]);
    expect(named()).toHaveLength(1);
    await click("Manage");
    await userEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]!);
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Remove",
      }),
    );
    await waitFor(() => expect(named()).toEqual([]));
  });

  it("doesn't move focus when a tab is opened by hand later", async () => {
    openPage("town=ROCHESTER&ld=17");
    await click("Invite a new Leader");
    await userEvent.click(screen.getByRole("tab", { name: "Users" }));
    scrollIntoView.mockClear();
    const inviteTab = screen.getByRole("tab", { name: "Invite New Users" });
    await userEvent.click(inviteTab);
    expect(inviteTab).toHaveFocus();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("never turns a missing district into the whole town", async () => {
    openPage("town=ROCHESTER");
    await openInviteForm();
    await click("Invite a new Leader");
    expect(cityPicker()).toHaveTextContent("ROCHESTER");
    expect(districtPicker()).toHaveTextContent("Select district");
    expect(screen.getByRole("button", { name: "Create Invite" })).toBeDisabled();
  });
});

describe("acting while a save or removal is running", () => {
  const manage = (name: RegExp) =>
    userEvent.click(
      within(screen.getByRole("row", { name })).getByRole("button", {
        name: "Manage",
      }),
    );
  const twoLeaders = [
    leader("leader-1", "Lee Leader"),
    leader("leader-2", "Mo Leader"),
  ];

  it("stops offering the area in another Leader's form once it's given out", async () => {
    openPage("town=ROCHESTER&ld=17", twoLeaders);
    await manage(/^Lee Leader/);
    const finish = holdNextRequest();
    await click("Add");
    await manage(/^Mo Leader/);
    expect(districtPicker()).toHaveTextContent("17");
    finish();
    await screen.findByRole("region", { name: "Leader assigned" });
    expect(cityPicker()).toHaveTextContent("Select city");
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
  });

  it("keeps a district picked in another Leader's form during the save", async () => {
    openPage("town=ROCHESTER&ld=17", twoLeaders);
    await manage(/^Lee Leader/);
    const finish = holdNextRequest();
    await click("Add");
    await manage(/^Mo Leader/);
    await pick(districtPicker(), "25");
    finish();
    await screen.findByRole("region", { name: "Leader assigned" });
    expect(cityPicker()).toHaveTextContent("ROCHESTER");
    expect(districtPicker()).toHaveTextContent("25");
  });

  it("takes the area out of an invite being typed, and keeps the rest", async () => {
    openPage("town=ROCHESTER&ld=17", twoLeaders);
    await manage(/^Lee Leader/);
    const finish = holdNextRequest();
    await click("Add");
    await openInviteForm();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
    finish();
    await screen.findByRole("region", { name: "Leader assigned" });
    expect(screen.getByLabelText("Email Address")).toHaveValue(
      "new@example.test",
    );
    expect(screen.getByText("Jurisdiction scope")).toBeInTheDocument();
    expect(screen.getByText("No jurisdictions added yet.")).toBeInTheDocument();
  });

  describe("on an invite form open when the area is given out", () => {
    const inviteTab = () => screen.getByRole("tab", { name: "Invite New Users" });
    const roleShown = () =>
      screen
        .getAllByRole("combobox")
        .find((box) => /^(Leader|Admin|Read Access)$/.test(box.textContent ?? ""))!;

    /** Opens the page and starts giving its area to Lee; the returned function finishes that. */
    async function startAssigning(query: string, district?: string) {
      openPage(query, twoLeaders);
      await manage(/^Lee Leader/);
      if (district) await pick(districtPicker(), district);
      const finish = holdNextRequest();
      await click("Add");
      return async () => {
        finish();
        await screen.findByRole("region", { name: "Leader assigned" });
      };
    }

    it("keeps a draft that also has another area", async () => {
      const finish = await startAssigning("town=ROCHESTER&ld=17");
      await userEvent.click(inviteTab());
      await pick(cityPicker(), "GREECE");
      await pick(districtPicker(), "50");
      await click("Add");
      await finish();
      expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(2);
      expect(roleShown()).toHaveTextContent("Leader");
    });

    it("blanks an untouched form", async () => {
      const finish = await startAssigning("town=ROCHESTER&ld=17");
      await userEvent.click(inviteTab());
      expect(roleShown()).toHaveTextContent("Leader");
      await finish();
      expect(roleShown()).toHaveTextContent("Read Access");
    });

    it("keeps the Leader role the Admin asked for", async () => {
      const finish = await startAssigning("town=ROCHESTER&ld=17");
      await click("Invite a new Leader");
      await finish();
      expect(roleShown()).toHaveTextContent("Leader");
      expect(screen.getByText("No jurisdictions added yet.")).toBeInTheDocument();
    });

    it.each<[string, () => Promise<void>]>([
      [
        "a typed email",
        () =>
          userEvent.type(
            screen.getByLabelText("Email Address"),
            "new@example.test",
          ),
      ],
      [
        "a typed message",
        () =>
          userEvent.type(
            screen.getByLabelText("Custom Message (Optional)"),
            "Welcome",
          ),
      ],
      [
        "a changed expiry",
        () => pick(screen.getByText("7 days").closest("button")!, "30 days"),
      ],
      [
        "Leader picked by hand",
        async () => {
          await pick(roleShown(), "Admin");
          await pick(roleShown(), "Leader");
        },
      ],
    ])("keeps the role of a draft with %s", async (_, edit) => {
      const finish = await startAssigning("town=ROCHESTER&ld=17");
      await userEvent.click(inviteTab());
      await edit();
      await finish();
      expect(roleShown()).toHaveTextContent("Leader");
      expect(screen.getByText("No jurisdictions added yet.")).toBeInTheDocument();
    });

    it("keeps a different town waiting to be added", async () => {
      const finish = await startAssigning("town=ROCHESTER&ld=17");
      await userEvent.click(inviteTab());
      await pick(cityPicker(), "GREECE");
      await finish();
      expect(roleShown()).toHaveTextContent("Leader");
      expect(cityPicker()).toHaveTextContent("GREECE");
    });

    it("forgets that choice once an invite is saved", async () => {
      const finish = await startAssigning("town=ROCHESTER&ld=17");
      await openInviteForm();
      await click("Remove");
      await pick(cityPicker(), "GREECE");
      await pick(districtPicker(), "50");
      await click("Add");
      await click("Create Invite");
      await screen.findByRole("region", { name: "Leader invited" });
      expect(roleShown()).toHaveTextContent("Leader");
      await finish();
      expect(roleShown()).toHaveTextContent("Read Access");
    });

    it("drops the area from a draft that is for another role just then", async () => {
      const finish = await startAssigning("town=ROCHESTER&ld=17");
      await userEvent.click(inviteTab());
      await pick(roleShown(), "Admin");
      await finish();
      expect(roleShown()).toHaveTextContent("Admin");
      await pick(roleShown(), "Leader");
      expect(screen.getByText("No jurisdictions added yet.")).toBeInTheDocument();
    });

    it("clears a waiting town", async () => {
      const finish = await startAssigning("town=ROCHESTER", "17");
      await openInviteForm();
      expect(cityPicker()).toHaveTextContent("ROCHESTER");
      await finish();
      expect(cityPicker()).toHaveTextContent("Select city");
    });
  });

  it("puts a town back in the builder when a new Leader is chosen", async () => {
    openPage("town=ROCHESTER");
    await openInviteForm();
    await pick(cityPicker(), "GREECE");
    await click("Invite a new Leader");
    expect(cityPicker()).toHaveTextContent("ROCHESTER");
    expect(districtPicker()).toHaveTextContent("Select district");
  });

  it("keeps a district already picked when a new Leader is chosen again", async () => {
    openPage("town=ROCHESTER");
    await openInviteForm();
    await pick(districtPicker(), "25");
    await click("Invite a new Leader");
    expect(districtPicker()).toHaveTextContent("25");
  });

  it("doesn't put the town back once one of its districts is in the draft", async () => {
    openPage("town=ROCHESTER");
    await openInviteForm();
    await pick(districtPicker(), "25");
    await click("Add");
    await click("Invite a new Leader");
    expect(cityPicker()).toHaveTextContent("Select city");
  });

  it("focuses the email field once a running save ends", async () => {
    openPage("town=ROCHESTER&ld=17");
    await openInviteForm();
    await click("Remove");
    await pick(
      screen
        .getAllByRole("combobox")
        .find((box) => box.textContent === "Leader")!,
      "Read Access",
    );
    const finish = holdNextRequest();
    await click("Create Invite");
    await click("Invite a new Leader");
    const email = screen.getByLabelText("Email Address");
    expect(email).not.toHaveFocus();
    finish();
    await waitFor(() => expect(email).toHaveFocus());
  });

  it("locks the invite form until the save finishes", async () => {
    openPage("town=ROCHESTER&ld=17");
    await openInviteForm();
    await pick(cityPicker(), "GREECE");
    await pick(districtPicker(), "50");
    expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    const finish = holdNextRequest();
    await click("Create Invite");

    const email = screen.getByLabelText("Email Address");
    const message = screen.getByLabelText("Custom Message (Optional)");
    const comboboxes = within(screen.getByRole("tabpanel")).getAllByRole(
      "combobox",
    );
    expect(comboboxes).toHaveLength(4);
    [
      email,
      message,
      ...comboboxes,
      screen.getByRole("button", { name: "Remove" }),
      screen.getByRole("button", { name: "Add" }),
    ].forEach((control) => expect(control).toBeDisabled());

    finish();
    await waitFor(() => expect(email).toBeEnabled());
    expect(message).toBeEnabled();
    expect(email).toHaveValue("");
  });

  describe("on an ordinary visit's saved note", () => {
    const note = () => screen.queryByText(/Open in Committees/);

    it("shows it only under the Leader who was given the area", async () => {
      openPage("", twoLeaders);
      await manage(/^Lee Leader/);
      await pick(cityPicker(), "GREECE");
      await pick(districtPicker(), "50");
      const finish = holdNextRequest();
      await click("Add");
      await manage(/^Mo Leader/);
      finish();
      await waitFor(() =>
        expect(
          within(screen.getByRole("row", { name: /^Lee Leader/ })).getAllByRole(
            "cell",
          )[3],
        ).toHaveTextContent("1"),
      );
      expect(note()).not.toBeInTheDocument();
      await manage(/^Lee Leader/);
      expect(note()).toHaveTextContent("Assigned to Lee Leader.");
    });

    it("drops it when the Remove dialog was closed before the reply", async () => {
      openPage("", twoLeaders);
      await manage(/^Lee Leader/);
      await pick(cityPicker(), "GREECE");
      await pick(districtPicker(), "50");
      await click("Add");
      await waitFor(() => expect(note()).toBeInTheDocument());
      await click("Remove");
      const finish = holdNextRequest(() =>
        Promise.resolve(mockJsonResponse({ success: true })),
      );
      const dialog = within(await screen.findByRole("dialog"));
      await userEvent.click(dialog.getByRole("button", { name: "Remove" }));
      await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
      expect(note()).toBeInTheDocument();
      finish();
      await waitFor(() => expect(note()).not.toBeInTheDocument());
    });
  });

  describe("on the Remove dialog", () => {
    const users = twoLeaders.map((user, i) => ({
      ...user,
      jurisdictions: [
        {
          id: `held-${i}`,
          cityTown: "GREECE",
          legDistrict: 50,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    }));
    const count = (name: RegExp) =>
      // An open dialog hides the table from assistive technology.
      within(screen.getByRole("row", { name, hidden: true })).getAllByRole(
        "cell",
        { hidden: true },
      )[3]?.textContent;
    const inDialog = async (name: string) =>
      userEvent.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name }),
      );

    it("removes only the row it was confirmed for when another's is open", async () => {
      openPage("", users);
      await manage(/^Lee Leader/);
      await click("Remove");
      const finish = holdNextRequest(() =>
        Promise.resolve(mockJsonResponse({ success: true })),
      );
      await inDialog("Remove");
      await inDialog("Cancel");
      await manage(/^Mo Leader/);
      await click("Remove");
      finish();
      await waitFor(() => expect(count(/^Lee Leader/)).toBe("0"));
      expect(count(/^Mo Leader/)).toBe("1");
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it("offers the area again when the dialog was closed first", async () => {
      openPage("town=ROCHESTER&ld=17");
      await click("Manage");
      await click("Add");
      await screen.findByRole("region", { name: "Leader assigned" });
      await click("Remove");
      const finish = holdNextRequest(() =>
        Promise.resolve(mockJsonResponse({ success: true })),
      );
      await inDialog("Remove");
      await inDialog("Cancel");
      finish();
      expect(
        await screen.findByText("Assign a Leader to ROCHESTER — LD 17"),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("region", { name: "Leader assigned" }),
      ).not.toBeInTheDocument();
    });
  });
});

describe("the Users list after a change", () => {
  const before = [leader("leader-1", "Lee Leader")];
  const after = [
    {
      ...leader("leader-1", "Lee Leader"),
      jurisdictions: [
        {
          id: "jurisdiction-1",
          cityTown: "ROCHESTER",
          legDistrict: 17,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    },
  ];
  // The page remembers an unfinished reload between tests; new data settles it.
  beforeEach(() => {
    const page = openPage("", before);
    page.rerender(usersPage("", after));
    page.unmount();
    mockRefresh.mockReset();
  });
  const count = () =>
    within(screen.getByRole("row", { name: /^Lee Leader/ })).getAllByRole(
      "cell",
    )[3]?.textContent;

  it("is reloaded on return when leaving cut the first reload short", async () => {
    const first = openPage("town=ROCHESTER&ld=17", before);
    expect(mockRefresh).not.toHaveBeenCalled();
    await click("Manage");
    await click("Add");
    await screen.findByRole("region", { name: "Leader assigned" });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    first.unmount();

    // Back restores the page with the data it had before the save.
    const second = openPage("town=ROCHESTER&ld=17", before);
    expect(mockRefresh).toHaveBeenCalledTimes(2);
    expect(count()).toBe("0");
    second.rerender(usersPage("town=ROCHESTER&ld=17", after));
    expect(count()).toBe("1");
    second.unmount();

    openPage("town=ROCHESTER&ld=17", after);
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });

  it("doesn't refill the invite form when a reload lands", async () => {
    const page = openPage("town=ROCHESTER&ld=17", before);
    await click("Invite a new Leader");
    const privilegeSelect = () =>
      screen
        .getAllByRole("combobox")
        .find((select) =>
          /^(Leader|Read Access)$/.test(select.textContent ?? ""),
        );
    await pick(privilegeSelect()!, "Read Access");
    page.rerender(usersPage("town=ROCHESTER&ld=17", after));
    expect(privilegeSelect()).toHaveTextContent("Read Access");
  });

  it("is reloaded when the Remove dialog is closed during the request", async () => {
    openPage("", after);
    await click("Manage");
    await click("Remove");
    let finish: () => void = () => undefined;
    fetchMock.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      return mockJsonResponse({ success: true });
    });
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Remove" }));
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(mockRefresh).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  });

  it("is still right after switching tabs, and after a removal", async () => {
    const page = openPage("", before);
    page.rerender(usersPage("", after));
    await userEvent.click(
      screen.getByRole("tab", { name: "Invite New Users" }),
    );
    await userEvent.click(screen.getByRole("tab", { name: "Users" }));
    expect(count()).toBe("1");

    mockRefresh.mockReset();
    await click("Manage");
    await click("Remove");
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Remove",
      }),
    );
    await waitFor(() => expect(count()).toBe("0"));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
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
