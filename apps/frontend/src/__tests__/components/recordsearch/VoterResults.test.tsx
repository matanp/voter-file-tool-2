/**
 * Record search results (ui-makeover/09): the list's rows, the detail pane and
 * sheet, the links into the committees workspace, and the form that folds away.
 */
import React from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { PrivilegeLevel } from "@prisma/client";
import { RecordsList } from "~/app/recordsearch/RecordsList";
import { clearSavedRecordSearch } from "~/lib/savedRecordSearch";
import { VoterDetail } from "~/app/recordsearch/VoterDetail";
import { VoterRecordTable } from "~/app/recordsearch/VoterRecordTable";
import { GlobalContext } from "~/components/providers/GlobalContext";
import type { RecordSearchResult } from "~/lib/recordSearch";
import { SEARCH_MODE_STORAGE_KEY } from "~/lib/useSearchModePreference";
import {
  addFilter,
  createMockDropdownLists,
  renderWithVoterSearchProvider,
} from "../../utils/searchTestUtils";
import { createMockVoterRecord } from "../../utils/testUtils";
import {
  fetchJsonResponse,
  installFetchMock,
} from "../../utils/mocks";

const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("next-auth/react", () => ({
  useSession: () => ({
    status: "authenticated",
    data: { user: { privilegeLevel: "Admin" } },
  }),
}));
let mockDesktop = true;
const mockWidthListeners = new Set<() => void>();
jest.mock("~/hooks/useIsDesktop", () => ({
  useIsDesktop: () =>
    jest.requireActual<typeof React>("react").useSyncExternalStore(
      (listener) => {
        mockWidthListeners.add(listener);
        return () => mockWidthListeners.delete(listener);
      },
      () => mockDesktop,
    ),
}));
/** Resizes across the phone breakpoint with the page open. */
const resizeTo = (width: "phone" | "desktop") =>
  act(() => {
    mockDesktop = width === "desktop";
    mockWidthListeners.forEach((listener) => listener());
  });

const voter = (
  n: number,
  patch: Partial<RecordSearchResult> = {},
): RecordSearchResult => ({
  ...createMockVoterRecord({
    VRCNUM: `TEST${n}`,
    firstName: "ALEX",
    middleInitial: null,
    lastName: "SAMPLE",
    suffixName: null,
    houseNum: 100 + n,
    street: "EXAMPLE ST",
    apartment: null,
    townCode: "080",
    L_T: "17",
    electionDistrict: n,
    party: "DEM",
  }),
  ...patch,
});
const committee = (committeeListId: number, electionDistrict: number) => ({
  committeeListId,
  cityTown: "ROCHESTER",
  legDistrict: 17,
  electionDistrict,
});

function renderPage(actingPrivilege: PrivilegeLevel = PrivilegeLevel.Admin) {
  renderWithVoterSearchProvider(
    <GlobalContext.Provider
      value={{ actingPrivilege, setActingPrivilege: jest.fn() }}
    >
      <RecordsList dropdownList={createMockDropdownLists()} />
    </GlobalContext.Provider>,
  );
  return userEvent.setup();
}

async function search(
  records: RecordSearchResult[],
  {
    total = records.length,
    acting = PrivilegeLevel.Admin as PrivilegeLevel,
  } = {},
) {
  const fetchMock = installFetchMock(async () =>
    fetchJsonResponse({ data: records, totalRecords: total }),
  );
  const user = renderPage(acting);
  await user.type(screen.getByLabelText("Last name"), "Sample");
  await user.click(screen.getByRole("button", { name: "Search" }));
  await screen.findByText(/^[\d,]+ voters?/);
  return { user, fetchMock };
}
const rows = () =>
  within(screen.getByRole("list", { name: "Voter records" })).getAllByRole(
    "button",
  );
const form = () => document.getElementById("voter-search-form")!;

beforeEach(() => {
  clearSavedRecordSearch();
  mockDesktop = true;
  mockPush.mockClear();
  window.localStorage.clear();
});

describe("results list", () => {
  it("gives same-name voters rows with distinct names and no details button", async () => {
    await search([voter(1), voter(2)]);
    const names = rows().map((row) => row.textContent);
    expect(names[0]).toContain("101 EXAMPLE ST · ROCHESTER · LD 17 · ED 1");
    expect(names[1]).toContain("102 EXAMPLE ST · ROCHESTER · LD 17 · ED 2");
    expect(
      screen.queryByRole("button", { name: /details/i }),
    ).not.toBeInTheDocument();
  });

  it("puts the count and what was searched for at the top", async () => {
    await search([voter(1), voter(2)], { total: 1234 });
    expect(
      screen.getByText("1,234 voters · showing 2", { normalizer: (t) => t }),
    ).toHaveAttribute("aria-live", "polite");
    expect(
      within(screen.getByRole("list", { name: "Searched for" })).getByText(
        "Last name: Sample",
      ),
    ).toBeInTheDocument();
  });

  it("loads the next page and moves focus to its first row", async () => {
    const { user, fetchMock } = await search([voter(1)], { total: 2 });
    fetchMock.mockImplementation(async () =>
      fetchJsonResponse({ data: [voter(2)], totalRecords: 2 }),
    );
    await user.click(screen.getByRole("button", { name: "Load 1 more" }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[1]).toHaveFocus();
    expect(
      screen.queryByRole("button", { name: /^Load/ }),
    ).not.toBeInTheDocument();
  });

  it("asks for the page after the last one it has", async () => {
    const { user, fetchMock } = await search([voter(1)], { total: 3 });
    for (const n of [2, 3]) {
      fetchMock.mockImplementation(async () =>
        fetchJsonResponse({ data: [voter(n)], totalRecords: 3 }),
      );
      await user.click(screen.getByRole("button", { name: /^Load/ }));
      await waitFor(() => expect(rows()).toHaveLength(n));
      const [, init] = fetchMock.mock.lastCall as [string, RequestInit];
      expect(JSON.parse(init.body as string)).toMatchObject({ page: n });
    }
  });

  it("leaves focus alone when the user has moved on before the next page arrives", async () => {
    const { user, fetchMock } = await search([voter(1)], { total: 2 });
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (answer = resolve));
    fetchMock.mockImplementation(async () => {
      await held;
      return fetchJsonResponse({ data: [voter(2)], totalRecords: 2 });
    });
    await user.click(screen.getByRole("button", { name: "Load 1 more" }));
    await user.click(screen.getByLabelText("First name"));
    answer();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getByLabelText("First name")).toHaveFocus();
  });

  it("can load more again after a page fails", async () => {
    const { user, fetchMock } = await search([voter(1)], { total: 2 });
    fetchMock.mockImplementation(async () => {
      throw new Error("offline");
    });
    await user.click(screen.getByRole("button", { name: "Load 1 more" }));
    expect(
      await screen.findByRole("button", { name: "Load 1 more" }),
    ).toBeInTheDocument();
    expect(rows()).toHaveLength(1);
  });

  it("drops a page of the previous search that arrives after a new one", async () => {
    const { user, fetchMock } = await search([voter(1)], { total: 2 });
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (answer = resolve));
    fetchMock.mockImplementationOnce(async () => {
      await held;
      return fetchJsonResponse({ data: [voter(2)], totalRecords: 2 });
    });
    await user.click(screen.getByRole("button", { name: "Load 1 more" }));
    fetchMock.mockImplementation(async () =>
      fetchJsonResponse({ data: [voter(3)], totalRecords: 1 }),
    );
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("1 voter");
    await act(async () => {
      answer();
      await held;
    });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("103 EXAMPLE ST");
  });
});

describe("overlapping searches", () => {
  type Answer = ReturnType<typeof fetchJsonResponse> | Error;

  /** Answers each request by hand, in any order. */
  function holdRequests(fetchMock: ReturnType<typeof installFetchMock>) {
    const answers: ((res: Answer) => void)[] = [];
    fetchMock.mockImplementation(
      () =>
        new Promise<Exclude<Answer, Error>>((resolve, reject) =>
          answers.push((res) =>
            res instanceof Error ? reject(res) : resolve(res),
          ),
        ),
    );
    return async (i: number, res: Answer) => {
      await act(async () => {
        answers[i]!(res);
        await Promise.resolve();
      });
    };
  }
  const found = (n: number, total = 1) =>
    fetchJsonResponse({ data: [voter(n)], totalRecords: total });
  const submit = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole("button", { name: "Search" }));

  it("keeps the newer search's results when the older one fails late", async () => {
    const { user, fetchMock } = await search([voter(1)]);
    const answer = holdRequests(fetchMock);
    await submit(user);
    await submit(user);
    await answer(1, found(3));
    await answer(0, new Error("timed out"));
    expect(rows()[0]).toHaveTextContent("103 EXAMPLE ST");
    expect(screen.queryByText("Search failed")).not.toBeInTheDocument();
  });

  it("keeps searching until the newest search answers", async () => {
    const { user, fetchMock } = await search([voter(1)]);
    const answer = holdRequests(fetchMock);
    await submit(user);
    await submit(user);
    await answer(0, found(2));
    expect(screen.getByText("Searching…")).toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Voter records" }),
    ).not.toBeInTheDocument();
    await answer(1, found(3));
    expect(rows()[0]).toHaveTextContent("103 EXAMPLE ST");
  });

  it("doesn't hold up the new list's Load more on the old list's page", async () => {
    const { user, fetchMock } = await search([voter(1)], { total: 2 });
    const answer = holdRequests(fetchMock);
    await user.click(screen.getByRole("button", { name: "Load 1 more" }));
    await submit(user);
    await answer(1, found(3, 2));
    expect(
      screen.getByRole("button", { name: "Load 1 more" }),
    ).toBeInTheDocument();
  });
});

describe("Export", () => {
  it("goes to the voter list report", async () => {
    const { user } = await search([voter(1)]);
    await user.click(screen.getByRole("button", { name: "Export" }));
    expect(mockPush).toHaveBeenCalledWith("/voter-list-reports");
  });

  it("is for Admins only", async () => {
    await search([voter(1)], { acting: PrivilegeLevel.Leader });
    expect(
      screen.queryByRole("button", { name: "Export" }),
    ).not.toBeInTheDocument();
  });

  it("is disabled with the reason shown when there are too many records", async () => {
    await search([voter(1)], { total: 20001 });
    const button = screen.getByRole("button", { name: "Export" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/larger than 20,000 records/);
  });
});

describe("details", () => {
  it("on desktop, shows the first voter and then the chosen one beside the list", async () => {
    const { user } = await search([voter(1), voter(2)]);
    const pane = screen.getByRole("region", { name: "Voter details" });
    expect(within(pane).getByText("101 EXAMPLE ST")).toBeInTheDocument();
    expect(rows()[0]).toHaveAttribute("aria-current", "true");

    await user.click(rows()[1]!);
    expect(within(pane).getByText("102 EXAMPLE ST")).toBeInTheDocument();
    expect(rows()[1]).toHaveAttribute("aria-current", "true");
    expect(rows()[0]).not.toHaveAttribute("aria-current");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("on desktop, choosing a row by keyboard moves into the details and Escape returns", async () => {
    const { user } = await search([voter(1), voter(2)]);
    act(() => rows()[1]!.focus());
    await user.keyboard("{Enter}");
    const details = screen.getByRole("group", {
      name: "Details for ALEX SAMPLE",
    });
    expect(details).toHaveFocus();
    expect(within(details).getByText("102 EXAMPLE ST")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(rows()[1]).toHaveFocus();
  });

  it("on a phone, opens a sheet that has the name once and returns focus to the row", async () => {
    mockDesktop = false;
    const { user } = await search([voter(1), voter(2)]);
    await user.click(rows()[1]!);

    const sheet = screen.getByRole("dialog", { name: "ALEX SAMPLE" });
    expect(within(sheet).getAllByText(/ALEX SAMPLE/)).toHaveLength(1);
    expect(within(sheet).getByText("102 EXAMPLE ST")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(rows()[1]).toHaveFocus();
  });
});

describe("committee links", () => {
  const hrefs = () =>
    screen.queryAllByRole("link").map((a) => a.getAttribute("href"));

  it("links a member's badge to their committee's roster, once when it is their own ED", () => {
    render(
      <VoterDetail
        record={voter(6, {
          telephone: null,
          email: null,
          activeCommittee: committee(42, 6),
          homeCommittee: { ...committee(42, 6), openSeats: 1 },
        })}
        showCommittees
      />,
    );
    expect(hrefs()).toEqual(["/committees?committee=42&tab=roster"]);
  });

  it("links a non-member to their ED's committee", () => {
    render(
      <VoterDetail
        record={voter(6, {
          telephone: null,
          email: null,
          homeCommittee: { ...committee(42, 6), openSeats: 1 },
        })}
        showCommittees
      />,
    );
    expect(hrefs()).toEqual(["/committees?committee=42"]);
    expect(screen.getByRole("link")).toHaveTextContent(
      "Their ED's committee: ROCHESTER · LD 17 · ED 6",
    );
  });

  it("links both when the voter serves outside their ED", () => {
    render(
      <VoterDetail
        record={voter(6, {
          telephone: null,
          email: null,
          activeCommittee: committee(43, 7),
          homeCommittee: { ...committee(42, 6), openSeats: 1 },
        })}
        showCommittees
      />,
    );
    expect(hrefs()).toEqual([
      "/committees?committee=43&tab=roster",
      "/committees?committee=42",
    ]);
  });

  it("links nothing for acting roles below Leader", () => {
    render(
      <VoterDetail
        record={voter(6, {
          telephone: null,
          email: null,
          activeCommittee: committee(43, 7),
          homeCommittee: { ...committee(42, 6), openSeats: 1 },
        })}
        showCommittees={false}
      />,
    );
    expect(hrefs()).toEqual([]);
  });
});

describe("search form", () => {
  it("stays open on desktop in simple mode", async () => {
    await search([voter(1)]);
    expect(form()).not.toHaveClass("hidden");
    expect(
      screen.queryByRole("button", { name: "Edit search" }),
    ).not.toBeInTheDocument();
  });

  it("folds on a phone once there are results; Edit reopens it with the typed name", async () => {
    mockDesktop = false;
    const { user } = await search([voter(1)]);
    expect(form()).toHaveClass("hidden");

    await user.click(screen.getByRole("button", { name: "Edit search" }));
    expect(form()).not.toHaveClass("hidden");
    expect(screen.getByLabelText("First name")).toHaveFocus();
    expect(screen.getByLabelText("Last name")).toHaveValue("Sample");
    expect(screen.getByRole("button", { name: "Hide search" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("moves focus to Edit when folding would hide the focused Search button", async () => {
    mockDesktop = false;
    await search([voter(1)]);
    expect(screen.getByRole("button", { name: "Edit search" })).toHaveFocus();
  });

  it("puts focus on Search when a repeat search on a phone finds nothing", async () => {
    mockDesktop = false;
    const { user, fetchMock } = await search([voter(1)]);
    fetchMock.mockImplementation(async () =>
      fetchJsonResponse({ data: [], totalRecords: 0 }),
    );
    await user.click(screen.getByRole("button", { name: "Edit search" }));
    await user.type(screen.getByLabelText("Last name"), "x{Enter}");
    await screen.findByText("No voters found");
    expect(screen.getByRole("button", { name: "Search" })).toHaveFocus();
  });

  it("doesn't take focus when a phone with results is widened", async () => {
    mockDesktop = false;
    await search([voter(1)]);
    act(() => (document.activeElement as HTMLElement).blur());
    resizeTo("desktop");
    expect(form()).not.toHaveClass("hidden");
    expect(document.body).toHaveFocus();
  });

  it("doesn't reopen the sheet after widening and narrowing", async () => {
    mockDesktop = false;
    const { user } = await search([voter(1)]);
    await user.click(rows()[0]!);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    resizeTo("desktop");
    resizeTo("phone");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("stays open on a phone when nothing was found", async () => {
    mockDesktop = false;
    await search([]);
    expect(screen.getByText("No voters found")).toBeInTheDocument();
    expect(form()).not.toHaveClass("hidden");
  });

  it("switching to the builder with results showing keeps it open", async () => {
    const { user } = await search([voter(1)]);
    await user.click(screen.getByRole("button", { name: /Advanced search/ }));
    expect(window.localStorage.getItem(SEARCH_MODE_STORAGE_KEY)).toBe(
      "advanced",
    );
    expect(form()).not.toHaveClass("hidden");
    expect(rows()).toHaveLength(1);
  });
});

describe("advanced builder with results (ui-makeover/12)", () => {
  const resultsPane = () =>
    screen.getByRole("list", { name: "Voter records" }).closest("[data-stale]");
  const isStale = () =>
    screen
      .getByRole("list", { name: "Voter records" })
      .closest("[data-stale]") !== null;

  it("stays open on desktop after an advanced search", async () => {
    const { user } = await search([voter(1)]);
    await user.click(screen.getByRole("button", { name: /Advanced search/ }));
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText(/^1 voter/);
    expect(form()).not.toHaveClass("hidden");
    expect(
      screen.queryByRole("button", { name: "Edit search" }),
    ).not.toBeInTheDocument();
  });

  it("adds only the searched fields a row doesn't already show", async () => {
    const { user } = await search([
      voter(1, { email: "alex@example.com", telephone: "5855550100" }),
    ]);
    expect(rows()[0]).not.toHaveTextContent("alex@example.com");
    await user.click(screen.getByRole("button", { name: /Advanced search/ }));
    const editor = await addFilter(user, "Additional Criteria");
    await user.click(
      within(editor).getByRole("checkbox", {
        name: "Only records with an email",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() =>
      expect(rows()[0]).toHaveTextContent(
        /101 EXAMPLE ST · ROCHESTER · LD 17 · ED 1 · alex@example\.com$/,
      ),
    );
  });

  it("puts focus on the first filter when Edit reopens the form on a phone", async () => {
    mockDesktop = false;
    const { user } = await search([voter(1)]);
    await user.click(screen.getByRole("button", { name: "Edit search" }));
    await user.click(screen.getByRole("button", { name: /Advanced search/ }));
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(form()).toHaveClass("hidden"));

    await user.click(screen.getByRole("button", { name: "Edit search" }));
    expect(
      screen.getByRole("button", {
        name: "Edit filter Name: Last name: Sample",
      }),
    ).toHaveFocus();
  });

  it("dims the results while the criteria differ from the searched ones", async () => {
    const { user } = await search([voter(1)]);
    // Switching modes with the same name is not a change.
    await user.click(screen.getByRole("button", { name: /Advanced search/ }));
    expect(isStale()).toBe(false);

    await user.click(
      screen.getByRole("button", { name: "Remove Name filter" }),
    );
    expect(isStale()).toBe(true);
    expect(resultsPane()).toHaveClass("opacity-50");
    expect(screen.getByText(/Search to update/)).toHaveAttribute(
      "aria-live",
      "polite",
    );

    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(isStale()).toBe(false));
    expect(screen.queryByText(/Search to update/)).not.toBeInTheDocument();
  });

  it.each([true, false])(
    "says which blank filters a search left out, without dimming (desktop: %s)",
    async (desktop) => {
      mockDesktop = desktop;
      const { user } = await search([voter(1)]);
      if (!desktop) {
        await user.click(screen.getByRole("button", { name: "Edit search" }));
      }
      await user.click(screen.getByRole("button", { name: /Advanced search/ }));
      await addFilter(user, "Address");
      await user.click(screen.getByRole("button", { name: "Done" }));
      expect(isStale()).toBe(false);

      await user.click(screen.getByRole("button", { name: "Search" }));

      const note = await screen.findByText("Left out address, still blank.");
      await screen.findByText(/^1 voter/);
      expect(form().classList.contains("hidden")).toBe(!desktop);
      expect(note).toHaveAttribute("role", "status");
      expect(form()).not.toContainElement(note);
      expect(isStale()).toBe(false);
    },
  );

  it("dims the results when a simple-mode name is edited and not searched", async () => {
    const { user } = await search([voter(1)]);
    await user.type(screen.getByLabelText("Last name"), "s");
    expect(isStale()).toBe(true);
    await user.type(screen.getByLabelText("Last name"), "{Backspace}");
    expect(isStale()).toBe(false);
  });
});

describe("VoterRecordTable details (the other callers)", () => {
  it("names each details button and its popover after the voter, and returns focus on Escape", async () => {
    const user = userEvent.setup();
    render(
      <VoterRecordTable
        records={[
          voter(1, { DOB: new Date("1950-03-05T00:00:00Z") }),
          voter(2, { DOB: new Date("1961-01-02T00:00:00Z") }),
        ]}
        fieldsList={[]}
      />,
    );
    const button = screen.getByRole("button", {
      name: "See more details for ALEX SAMPLE, born 3/5/1950",
    });
    await user.click(button);
    expect(
      screen.getByRole("dialog", { name: "Details for ALEX SAMPLE" }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(button).toHaveFocus());
  });
});
