/**
 * Back and Forward to Voters restore the last search (ui-makeover/44): what comes back, when it
 * doesn't, the in-place committee refresh, and what clears it.
 */
import React from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { PrivilegeLevel } from "@prisma/client";
import { RecordsList } from "~/app/recordsearch/RecordsList";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { SavedRecordSearchGuard } from "~/components/providers/SavedRecordSearchGuard";
import {
  useVoterSearch,
  VoterSearchProvider,
} from "~/contexts/VoterSearchContext";
import type { RecordSearchResult } from "~/lib/recordSearch";
import {
  clearSavedRecordSearch,
  noteHistoryArrival,
} from "~/lib/savedRecordSearch";
import { withFreshCommittees } from "~/lib/refreshCommittees";
import { SEARCH_MODE_STORAGE_KEY } from "~/lib/useSearchModePreference";
import {
  addFilter,
  createMockDropdownLists,
  filterEditor,
} from "../../utils/searchTestUtils";
import { createMockVoterRecord } from "../../utils/testUtils";
import {
  fetchJsonResponse,
  installFetchMock,
  mockRealPrivilegeHierarchy,
} from "../../utils/mocks";

const mockCapture = jest.fn<void, unknown[]>();
jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: (...args: unknown[]) => mockCapture(...args) },
}));
let mockParams = "";
let mockPathname = "/recordsearch";
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(mockParams),
  usePathname: () => mockPathname,
}));
type MockUser = { id: string; privilegeLevel: string } | null;
let mockUser: MockUser;
jest.mock("next-auth/react", () => ({
  useSession: () => ({
    status: mockUser ? "authenticated" : "unauthenticated",
    data: mockUser ? { user: mockUser } : null,
  }),
}));
let mockDesktop = true;
jest.mock("~/hooks/useIsDesktop", () => ({ useIsDesktop: () => mockDesktop }));

/** The mock API's page: smaller than the real 100, to keep the lists quick to query. */
const PAGE_SIZE = 10;
const committee = (electionDistrict: number) => ({
  committeeListId: electionDistrict,
  cityTown: "ROCHESTER",
  legDistrict: 17,
  electionDistrict,
});
const voter = (
  n: number,
  patch: Partial<RecordSearchResult> = {},
): RecordSearchResult => ({
  ...createMockVoterRecord({
    VRCNUM: `TEST${n}`,
    firstName: `ALEX${n}`,
    lastName: "SAMPLE",
  }),
  ...patch,
});
const voters = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => voter(from + i));

type Body = { page: number; searchQuery: unknown; includeCommittee: boolean };
type Respond = (
  body: Body,
) =>
  | ReturnType<typeof fetchJsonResponse>
  | Promise<ReturnType<typeof fetchJsonResponse>>;
let respond: Respond;
let requests: Body[];
/** Answers from `all`, a page at a time, like the API. */
const serve =
  (all: RecordSearchResult[]): Respond =>
  ({ page }) =>
    fetchJsonResponse({
      data: all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
      totalRecords: all.length,
    });

function ExportCriteria() {
  const { flattenedSearchQuery, clearSearchQuery } = useVoterSearch();
  return (
    <>
      <p data-testid="export-criteria">
        {JSON.stringify(flattenedSearchQuery)}
      </p>
      <button type="button" onClick={clearSearchQuery}>
        Clear export criteria
      </button>
    </>
  );
}
const exportCriteria = () => screen.getByTestId("export-criteria").textContent;
function App({
  page,
  acting,
}: {
  page: "voters" | "other";
  acting: PrivilegeLevel;
}) {
  return (
    <GlobalContext.Provider
      value={{ actingPrivilege: acting, setActingPrivilege: jest.fn() }}
    >
      <SavedRecordSearchGuard />
      <VoterSearchProvider>
        <ExportCriteria />
        {page === "voters" && (
          <RecordsList dropdownList={createMockDropdownLists()} />
        )}
      </VoterSearchProvider>
    </GlobalContext.Provider>
  );
}

/** The app, with a history of its own: `leave` and `visit` push an entry, `back` returns to one. */
function openVoters() {
  let acting: PrivilegeLevel = PrivilegeLevel.Admin;
  let page: "voters" | "other" = "voters";
  let entry: unknown;
  const user = userEvent.setup();
  const view = render(<App page={page} acting={acting} />);
  const show = (next: typeof page) => {
    page = next;
    mockPathname = next === "voters" ? "/recordsearch" : "/committees";
    view.rerender(<App page={page} acting={acting} />);
  };
  return {
    user,
    leave: () => {
      entry = window.history.state;
      window.history.pushState({}, "");
      show("other");
    },
    /** Back when Next has to fetch the page again: it replaces the entry's state first. */
    backWithRefetch: () => {
      window.history.replaceState(entry, "");
      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate", { state: entry }));
      });
      window.history.replaceState({ __NA: true }, "");
      show("voters");
    },
    /** Goes to another Voters entry with Voters open, which keeps the page mounted. */
    jumpTo: (state: unknown) => {
      window.history.replaceState(state, "");
      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate", { state }));
      });
    },
    back: () => {
      window.history.replaceState(entry, "");
      show("voters");
    },
    visit: () => {
      window.history.pushState({}, "");
      show("voters");
    },
    refresh: () => show(page),
    refreshAt: (pathname: string) => {
      mockPathname = pathname;
      view.rerender(<App page={page} acting={acting} />);
    },
    setUser: (next: MockUser) => {
      mockUser = next;
      show(page);
    },
    setActing: (next: PrivilegeLevel) => {
      acting = next;
      show(page);
    },
  };
}

async function searchByLastName(user: UserEvent, name = "Sample") {
  const input = screen.getByLabelText("Last name");
  await user.clear(input);
  await user.type(input, name);
  await user.click(screen.getByRole("button", { name: "Search" }));
  await screen.findByText(/^[\d,]+ voters?/);
}
const list = () => screen.getByRole("list", { name: "Voter records" });
const rows = () => within(list()).getAllByRole("button");
const chips = () =>
  within(screen.getByRole("list", { name: "Searched for" }))
    .getAllByRole("listitem")
    .map((chip) => chip.textContent);
const events = (name: string) =>
  mockCapture.mock.calls.filter(([event]) => event === name);
const expectBlank = () => {
  expect(
    screen.queryByRole("list", { name: "Voter records" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("list", { name: "Searched for" }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("Last name")).toHaveValue("");
};
/** Lets the refresh's response arrive and apply. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

beforeEach(() => {
  clearSavedRecordSearch();
  mockCapture.mockClear();
  mockParams = "";
  mockPathname = "/recordsearch";
  mockUser = { id: "u1", privilegeLevel: "Admin" };
  mockDesktop = true;
  mockRealPrivilegeHierarchy();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/recordsearch");
  requests = [];
  respond = serve(voters(1, 3));
  installFetchMock(async (_url, init) => {
    const body = JSON.parse(init?.body as string) as Body;
    requests.push(body);
    return respond(body);
  });
});

describe("restoring on Back", () => {
  it("shows the results at once, with the form, chips and Export criteria", async () => {
    const app = openVoters();
    await searchByLastName(app.user);
    const exported = exportCriteria();
    expect(exported).toContain("Sample");
    app.leave();
    await app.user.click(
      screen.getByRole("button", { name: "Clear export criteria" }),
    );
    // Never answers, so what shows can only be the saved search.
    respond = () => new Promise(() => undefined);
    app.back();

    expect(rows()).toHaveLength(3);
    expect(screen.getByText("3 voters")).toBeInTheDocument();
    expect(screen.queryByText("Searching…")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Last name")).toHaveValue("Sample");
    expect(chips()).toEqual(["Last name: Sample"]);
    expect(exportCriteria()).toBe(exported);
    expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
  });

  it("sends no analytics events", async () => {
    const app = openVoters();
    await searchByLastName(app.user);
    app.leave();
    mockCapture.mockClear();
    app.back();
    await settle();

    expect(requests).toHaveLength(2);
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it("drops an edit that wasn't searched, so the results aren't dimmed", async () => {
    const app = openVoters();
    await searchByLastName(app.user);
    await app.user.type(screen.getByLabelText("Last name"), "xyz");
    expect(screen.getByText(/Search to update/)).toBeInTheDocument();
    app.leave();
    app.back();

    expect(screen.getByLabelText("Last name")).toHaveValue("Sample");
    expect(screen.queryByText(/Search to update/)).not.toBeInTheDocument();
    expect(document.querySelector("[data-stale]")).toBeNull();
  });

  it("brings back loaded pages, the selected voter and the scroll position, and loads the next page", async () => {
    respond = serve(voters(1, 25));
    const app = openVoters();
    await searchByLastName(app.user);
    await app.user.click(screen.getByRole("button", { name: "Load 15 more" }));
    await waitFor(() => expect(rows()).toHaveLength(20));
    await app.user.click(rows()[14]!);
    const scroller = list().parentElement!;
    act(() => {
      scroller.scrollTop = 4321;
      scroller.dispatchEvent(new Event("scroll"));
    });
    app.leave();
    requests = [];
    app.back();

    expect(rows()).toHaveLength(20);
    expect(
      screen.getByRole("group", { name: /Details for .*ALEX15/i }),
    ).toBeInTheDocument();
    expect(list().parentElement!.scrollTop).toBe(4321);
    await waitFor(() => expect(requests.map((r) => r.page)).toEqual([1, 2]));
    await settle();

    await app.user.click(screen.getByRole("button", { name: "Load 5 more" }));
    await waitFor(() => expect(rows()).toHaveLength(25));
    expect(requests.at(-1)!.page).toBe(3);
    expect(new Set(rows().map((row) => row.id)).size).toBe(25);
  });

  it("restores an advanced search with its date, without changing the saved mode", async () => {
    window.localStorage.setItem(SEARCH_MODE_STORAGE_KEY, "advanced");
    const app = openVoters();
    const editor = await addFilter(app.user, "Date of Birth");
    await app.user.click(
      within(editor).getByRole("button", { name: /^Select date of birth: / }),
    );
    await app.user.click(screen.getAllByRole("gridcell", { name: "15" })[0]!);
    const date = within(filterEditor()).getByRole("button", {
      name: /^Select date of birth: /,
    }).textContent;
    await app.user.click(screen.getByRole("button", { name: "Done" }));
    await app.user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("3 voters");
    const before = chips();
    app.leave();
    window.localStorage.setItem(SEARCH_MODE_STORAGE_KEY, "simple");
    app.back();

    expect(chips()).toEqual(before);
    expect(requests.at(-1)!.searchQuery).toEqual(requests[0]!.searchQuery);
    await app.user.click(
      screen.getByRole("button", { name: /^Edit filter Date of Birth/ }),
    );
    expect(
      within(filterEditor()).getByRole("button", {
        name: /^Select date of birth: /,
      }),
    ).toHaveTextContent(date);
    expect(window.localStorage.getItem(SEARCH_MODE_STORAGE_KEY)).toBe("simple");
  });

  it("lets a restored name filter gain the part it was searched without", async () => {
    window.localStorage.setItem(SEARCH_MODE_STORAGE_KEY, "advanced");
    const app = openVoters();
    const editor = await addFilter(app.user, "Name");
    await app.user.type(
      within(editor).getByPlaceholderText("Enter Last Name(s)"),
      "SAMPLE{Enter}",
    );
    await app.user.click(within(editor).getByRole("button", { name: "Done" }));
    await app.user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("3 voters");
    app.leave();
    app.back();

    await app.user.click(screen.getByRole("button", { name: /^Edit filter/ }));
    expect(
      within(filterEditor()).getByPlaceholderText("Enter First Name(s)"),
    ).toBeInTheDocument();
  });

  it("restores a search that found nobody", async () => {
    respond = serve([]);
    const app = openVoters();
    await searchByLastName(app.user);
    app.leave();
    app.back();

    expect(screen.getByText("No voters found")).toBeInTheDocument();
    expect(chips()).toEqual(["Last name: Sample"]);
  });

  it("on a phone, shows the list with the form folded and the sheet closed", async () => {
    mockDesktop = false;
    const app = openVoters();
    await searchByLastName(app.user);
    await app.user.click(rows()[1]!);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    app.leave();
    app.back();

    expect(rows()).toHaveLength(3);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit search" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("runs a search left before its results arrived again, and counts it once", async () => {
    let answer: () => void = () => undefined;
    respond = async (body) => {
      await new Promise<void>((resolve) => (answer = resolve));
      return serve(voters(1, 3))(body);
    };
    const app = openVoters();
    await app.user.type(screen.getByLabelText("Last name"), "Sample");
    await app.user.click(screen.getByRole("button", { name: "Search" }));
    app.leave();
    answer();
    await settle();
    respond = serve(voters(1, 3));
    app.back();

    expect(await screen.findByText("3 voters")).toBeInTheDocument();
    expect(screen.getByLabelText("Last name")).toHaveValue("Sample");
    expect(events("record_search_performed")).toHaveLength(1);
  });

  it("wins over a name in the URL, and doesn't search for it", async () => {
    const app = openVoters();
    await searchByLastName(app.user);
    app.leave();
    mockParams = "lastName=Other";
    app.back();
    await settle();

    expect(screen.getByLabelText("Last name")).toHaveValue("Sample");
    expect(JSON.stringify(requests)).not.toContain("Other");
  });

  it("restores a name search that came from the URL", async () => {
    mockParams = "lastName=Sample";
    const app = openVoters();
    await screen.findByText("3 voters");
    app.leave();
    mockParams = "";
    app.back();

    expect(rows()).toHaveLength(3);
    expect(screen.getByLabelText("Last name")).toHaveValue("Sample");
    await settle();
    expect(events("record_search_performed")).toHaveLength(1);
  });
});

describe("unusual ways back", () => {
  it("restores when Next refetches the page and replaces the entry's state", async () => {
    const app = openVoters();
    await searchByLastName(app.user);
    app.leave();
    app.backWithRefetch();
    expect(rows()).toHaveLength(3);
    // The entry has its id again, so the next Back works too.
    app.leave();
    app.back();
    expect(rows()).toHaveLength(3);
    // And a visit by link still starts blank.
    app.leave();
    app.visit();
    expectBlank();
  });

  it("forgets where Back went once another page opens", async () => {
    const app = openVoters();
    await searchByLastName(app.user);
    const state = window.history.state as unknown;
    app.leave();
    // Back, then a link elsewhere before Voters opened.
    noteHistoryArrival(state);
    app.refreshAt("/reports");
    app.visit();
    expectBlank();
  });

  it("follows a jump between two Voters entries", async () => {
    const app = openVoters();
    await searchByLastName(app.user);
    const searched = window.history.state as unknown;
    app.leave();
    app.visit();
    const blank = window.history.state as unknown;
    app.jumpTo(searched);
    expect(rows()).toHaveLength(3);
    app.jumpTo(blank);
    expectBlank();
  });
});

describe("the Voters link while on Voters", () => {
  it("keeps the search on screen, and Back still finds it", async () => {
    const app = openVoters();
    await searchByLastName(app.user);
    // Next replaces the entry's state, then sends the same page again.
    window.history.replaceState({ __NA: true }, "");
    app.refresh();
    expect(rows()).toHaveLength(3);
    app.leave();
    app.back();
    expect(rows()).toHaveLength(3);
  });
});

describe("not restoring", () => {
  it("starts blank on a new visit", async () => {
    const app = openVoters();
    await searchByLastName(app.user);
    app.leave();
    app.visit();
    expectBlank();
  });

  it("starts blank on Back to an entry whose search was replaced", async () => {
    const app = openVoters();
    await searchByLastName(app.user);
    const first = window.history.state as unknown;
    app.leave();
    app.visit();
    await searchByLastName(app.user, "Other");
    app.leave();
    window.history.replaceState(first, "");
    app.visit();
    expectBlank();
  });

  it("puts only an id in history, and nothing in the URL or browser storage", async () => {
    window.history.replaceState({ __NA: true, tree: "kept" }, "");
    const app = openVoters();
    await searchByLastName(app.user);

    expect(window.history.state).toEqual({
      __NA: true,
      tree: "kept",
      recordSearchId: expect.any(String) as unknown,
    });
    expect(
      JSON.stringify([
        window.history.state,
        window.location.href,
        { ...window.localStorage },
        { ...window.sessionStorage },
      ]),
    ).not.toMatch(/sample|alex/i);
  });
});

describe("refreshing committee details", () => {
  it("updates and clears committee fields in place, and changes nothing else", async () => {
    respond = serve([
      voter(1, {
        activeCommittee: committee(1),
        homeCommittee: { ...committee(1), openSeats: 1 },
      }),
      voter(2),
      voter(3, { pendingCommittees: [committee(3)] }),
    ]);
    const app = openVoters();
    await searchByLastName(app.user);
    await app.user.click(rows()[1]!);
    app.leave();
    // Reordered, renamed, one voter gone and one new.
    respond = serve([
      voter(9),
      voter(2, { firstName: "RENAMED", activeCommittee: committee(5) }),
      voter(1),
    ]);
    app.back();
    expect(rows()[0]).toHaveTextContent("Member");
    await waitFor(() => expect(rows()[1]).toHaveTextContent("Member"));

    expect(rows().map((row) => row.id)).toEqual([
      "voter-row-TEST1",
      "voter-row-TEST2",
      "voter-row-TEST3",
    ]);
    expect(rows()[0]).not.toHaveTextContent("Member");
    expect(rows()[1]).toHaveTextContent("ALEX2");
    const details = screen.getByRole("group", { name: /Details for .*ALEX2/i });
    expect(
      within(details).getByRole("link", { name: /Election District 5/ }),
    ).toHaveAttribute("href", expect.stringContaining("committee=5"));
  });

  it("changes nothing when it fails", async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    respond = serve([voter(1, { activeCommittee: committee(1) })]);
    const app = openVoters();
    await searchByLastName(app.user);
    app.leave();
    respond = () => fetchJsonResponse({ error: "boom" }, 500);
    app.back();
    await settle();

    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("Member");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["a new search", "Load more"])(
    "ignores a response that arrives after %s",
    async (action) => {
      respond = serve(voters(1, 15));
      const app = openVoters();
      await searchByLastName(app.user);
      app.leave();
      let answer: () => void = () => undefined;
      respond = async () => {
        await new Promise<void>((resolve) => (answer = resolve));
        return fetchJsonResponse({
          data: [voter(1, { activeCommittee: committee(1) })],
          totalRecords: 1,
        });
      };
      app.back();
      await waitFor(() => expect(requests).toHaveLength(2));
      const answerRefresh = answer;
      respond = serve(voters(1, 15));
      if (action === "Load more") {
        await app.user.click(
          screen.getByRole("button", { name: "Load 5 more" }),
        );
        await waitFor(() => expect(rows()).toHaveLength(15));
      } else {
        await searchByLastName(app.user, "Other");
      }
      answerRefresh();
      await settle();

      expect(rows()[0]).not.toHaveTextContent("Member");
    },
  );

  it("fetches one page when the user can't see committees", async () => {
    mockUser = { id: "u1", privilegeLevel: "ReadAccess" };
    respond = serve(voters(1, 15));
    const app = openVoters();
    await searchByLastName(app.user);
    await app.user.click(screen.getByRole("button", { name: "Load 5 more" }));
    await waitFor(() => expect(rows()).toHaveLength(15));
    app.leave();
    requests = [];
    app.back();
    await settle();

    expect(requests.map((r) => r.page)).toEqual([1]);
    expect(rows()).toHaveLength(15);
  });

  it.each([
    ["the session has ended", 401],
    ["the role may no longer search", 403],
  ])(
    "goes blank, Export's criteria included, when %s",
    async (_why, status) => {
      const app = openVoters();
      await searchByLastName(app.user);
      app.leave();
      respond = () => fetchJsonResponse({ error: "No access" }, status);
      app.back();
      await waitFor(expectBlank);
      expect(exportCriteria()).toBe("[]");

      app.leave();
      app.back();
      expectBlank();
    },
  );
});

describe("withFreshCommittees", () => {
  it("replaces and clears every committee field, and only those", () => {
    const home = { ...committee(1), openSeats: 1 };
    const [cleared, updated, missing] = withFreshCommittees(
      [
        voter(1, {
          activeCommittee: committee(1),
          pendingCommittees: [committee(2)],
          homeCommittee: home,
        }),
        voter(2),
        voter(3, { pendingCommittees: [committee(3)] }),
      ],
      [
        voter(2, {
          firstName: "RENAMED",
          activeCommittee: committee(4),
          pendingCommittees: [committee(5)],
          homeCommittee: home,
        }),
        voter(1),
      ],
    );
    expect(cleared).toEqual(voter(1));
    expect(updated).toEqual(
      voter(2, {
        activeCommittee: committee(4),
        pendingCommittees: [committee(5)],
        homeCommittee: home,
      }),
    );
    expect(missing).toEqual(voter(3, { pendingCommittees: [committee(3)] }));
  });
});

describe("clearing", () => {
  type OpenApp = ReturnType<typeof openVoters>;
  it.each<[string, (app: OpenApp) => void]>([
    ["sign-out", (app) => app.setUser(null)],
    [
      "a change of user",
      (app) => app.setUser({ id: "u2", privilegeLevel: "Admin" }),
    ],
    [
      "a change of real role",
      (app) => app.setUser({ id: "u1", privilegeLevel: "Leader" }),
    ],
    [
      "a change of acting role",
      (app) => app.setActing(PrivilegeLevel.ReadAccess),
    ],
  ])("Back starts blank after %s", async (_name, change) => {
    const app = openVoters();
    await searchByLastName(app.user);
    app.leave();
    change(app);
    app.back();
    expectBlank();
  });

  it("isn't undone by using the results still on screen", async () => {
    const app = openVoters();
    await searchByLastName(app.user);
    app.setActing(PrivilegeLevel.Leader);
    await app.user.click(rows()[1]!);
    app.leave();
    app.back();
    expectBlank();
  });
});
