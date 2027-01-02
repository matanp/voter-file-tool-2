/**
 * The workspace's map view: who gets the List/Map switch, what stays open, what
 * each step adds to browser history, focus, member search, and the by-town
 * table with Leader coverage.
 *
 * `next/navigation` is backed by an in-memory history, so tests can go Back.
 */
import React from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";

import { CommitteeWorkspace } from "~/app/committees/workspace/CommitteeWorkspace";
import type * as DetailPaneModule from "~/app/committees/workspace/CommitteeDetailPane";
import type * as HeaderModule from "~/app/committees/workspace/CommitteeWorkspaceHeader";
import type { CommitteeMapProps } from "~/app/committees/workspace/map/CommitteeMap";
import { GlobalContext } from "~/components/providers/GlobalContext";
import type { AreaCoverage } from "~/lib/committees/leaderCoverage";
import { summarizeEdRollups } from "~/lib/summarizeEdRollups";
import type { EdRollup } from "~/lib/validations/committee";
import { fetchJsonResponse, installFetchMock } from "../../utils/mocks";

const mockHistory = (() => {
  let entries = [new URLSearchParams()];
  let index = 0;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const paramsOf = (href: string) => new URL(href, "http://localhost").searchParams;
  return {
    get: () => entries[index] ?? new URLSearchParams(),
    length: () => entries.length,
    reset(query: string) {
      entries = [new URLSearchParams(query)];
      index = 0;
    },
    push(href: string) {
      entries = [...entries.slice(0, index + 1), paramsOf(href)];
      index += 1;
      notify();
    },
    replace(href: string) {
      entries[index] = paramsOf(href);
      notify();
    },
    back() {
      index -= 1;
      notify();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
})();
jest
  .spyOn(window.history, "pushState")
  .mockImplementation((_state, _unused, href) => mockHistory.push(String(href)));
jest
  .spyOn(window.history, "replaceState")
  .mockImplementation((_state, _unused, href) => mockHistory.replace(String(href)));

jest.mock("next/navigation", () => {
  const { useSyncExternalStore } = jest.requireActual<typeof React>("react");
  return {
    usePathname: () => "/committees",
    useSearchParams: () =>
      useSyncExternalStore(mockHistory.subscribe, mockHistory.get, mockHistory.get),
  };
});

jest.mock("~/components/providers/GlobalContext", () => {
  const { createContext } = jest.requireActual<typeof React>("react");
  return {
    GlobalContext: createContext({
      actingPrivilege: "Admin",
      setActingPrivilege: () => undefined,
    }),
  };
});

/** Stands in for the drawing: a button and an unfocusable shape per ED, and the props it was given. */
const mockMapProps = jest.fn<void, [CommitteeMapProps]>();
jest.mock("~/app/committees/workspace/map/CommitteeMap", () => ({
  CommitteeMap: (props: CommitteeMapProps) => {
    mockMapProps(props);
    return props.rollups.map((r) => (
      <React.Fragment key={r.committeeListId}>
        <button
          type="button"
          onClick={() => props.onSelectCommittee(r.committeeListId)}
        >
          {`Map ED ${r.committeeListId}`}
        </button>
        <svg>
          <path
            data-testid={`shape-${r.committeeListId}`}
            onClick={() => props.onSelectCommittee(r.committeeListId)}
          />
        </svg>
      </React.Fragment>
    ));
  },
}));

const mockRefresh = jest.fn<void, [() => void]>();
jest.mock("~/app/committees/workspace/CommitteeDetailPane", () => {
  const actual = jest.requireActual<typeof DetailPaneModule>(
    "~/app/committees/workspace/CommitteeDetailPane",
  );
  return {
    ...actual,
    CommitteeDetailPane: (
      props: React.ComponentProps<typeof actual.CommitteeDetailPane>,
    ) => {
      mockRefresh(props.detail.reload);
      return <actual.CommitteeDetailPane {...props} />;
    },
  };
});

const mockReportScope = jest.fn<void, [unknown]>();
jest.mock("~/app/committees/workspace/CommitteeWorkspaceHeader", () => {
  const actual = jest.requireActual<typeof HeaderModule>(
    "~/app/committees/workspace/CommitteeWorkspaceHeader",
  );
  return {
    CommitteeWorkspaceHeader: (props: HeaderModule.CommitteeWorkspaceHeaderProps) => {
      mockReportScope(props.reportScope);
      return <actual.CommitteeWorkspaceHeader {...props} />;
    },
  };
});

function rollup(
  committeeListId: number,
  cityTown: string,
  legDistrict: number,
  overrides: Partial<EdRollup> = {},
): EdRollup {
  return {
    committeeListId,
    cityTown,
    legDistrict,
    electionDistrict: committeeListId,
    filled: 2,
    totalSeats: 4,
    unassignedCount: 0,
    pendingCount: 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
    ...overrides,
  };
}

const ALL = [
  rollup(1, "GREECE", 1),
  rollup(2, "GREECE", 1, { pendingCount: 2 }),
  rollup(3, "PENFIELD", 2, { filled: 0 }),
  rollup(5, "ROCHESTER", 28, { filled: 0 }),
  rollup(6, "ROCHESTER", 29),
];

const AREAS: AreaCoverage[] = [
  { cityTown: "GREECE", legDistrict: 1, state: "hasLeader", leaders: ["Pat Doe"], hasOpenInvite: false },
  { cityTown: "PENFIELD", legDistrict: 2, state: "leaderInvited", leaders: [], hasOpenInvite: true },
  { cityTown: "ROCHESTER", legDistrict: 28, state: "noLeader", leaders: [], hasOpenInvite: false },
  { cityTown: "ROCHESTER", legDistrict: 29, state: "hasLeader", leaders: ["Sam Roe"], hasOpenInvite: false },
];

const outline = { d: "M0 0l9 0l0 9z", b: [0, 0, 9, 9], c: [5, 5, 1] };
const codeOf = (r: EdRollup) => r.legDistrict * 1000 + r.electionDistrict;
/** Penfield ED 3 borders Rochester EDs 5 and 6; the two empty ones are 3 and 5. */
const BOUNDARIES = {
  source: { url: "https://example.com/fixture.zip", sha256: "0" },
  crs: "EPSG:26918",
  origin: [0, 0],
  eds: Object.fromEntries(
    ALL.map((r) => [codeOf(r), { ...outline, town: r.cityTown }]),
  ),
  towns: Object.fromEntries(ALL.map((r) => [r.cityTown, outline])),
  areas: Object.fromEntries(
    ALL.map((r) => [`${r.cityTown}|${r.legDistrict}`, outline]),
  ),
  neighbors: [
    [1001, 1002],
    [2003, 28005],
    [2003, 29006],
  ],
};

/** Loaded files are kept by name, so each test gets its own. */
let boundaryName = "";
let boundaryPath = "";
let fileNumber = 0;
let boundaryReply: () => ReturnType<typeof fetchJsonResponse>;
/** What the roster endpoint now says, for a grid that reloads. */
let roster: EdRollup[];

const COVERAGE_PATH = "/api/admin/leader-coverage";
let coverageReply: () => ReturnType<typeof fetchJsonResponse>;
let requests: string[];
/** The roster endpoint's second page, for a workspace rendered without a seed. */
let secondPage: () => Promise<ReturnType<typeof fetchJsonResponse>>;

const scopeFilters = () => ({
  towns: [...new Set(ALL.map((r) => r.cityTown))],
  legDistricts: AREAS.map(({ cityTown, legDistrict }) => ({ cityTown, legDistrict })),
});

function detailFor(r: EdRollup) {
  return {
    committee: {
      committeeListId: r.committeeListId,
      cityTown: r.cityTown,
      legDistrict: r.legDistrict,
      electionDistrict: r.electionDistrict,
      termId: "term-1",
      ltedWeight: null,
      assemblyDistrict: "134",
    },
    term: {
      id: "term-1",
      label: "2024–2026",
      startDate: "2024-01-01",
      endDate: "2026-12-31",
    },
    maxSeatsPerLted: 4,
    requireAssemblyDistrictMatch: true,
    rollup: r,
    rows: [],
    designationWeightSummary: {
      totalWeight: 0,
      totalContributingSeats: 0,
      seats: [],
      missingWeightSeatNumbers: [],
    },
    pending: [],
    pendingExitReports: [],
    history: { events: [], hasMore: false },
  };
}

const HIT = {
  membershipId: "m-6",
  committeeListId: 6,
  cityTown: "ROCHESTER",
  legDistrict: 29,
  electionDistrict: 6,
  firstName: "Robin",
  middleInitial: null,
  lastName: "Madeup",
  suffixName: null,
  status: "active",
};
const PENDING_HIT = {
  ...HIT,
  membershipId: "m-6-pending",
  firstName: "Robbie",
  status: "pending",
};

function setViewport(desktop: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: jest.fn(() => ({
      matches: desktop,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    })),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  setViewport(true);
  requests = [];
  boundaryName = `workspace-${++fileNumber}.json`;
  boundaryPath = `/boundaries/${boundaryName}`;
  coverageReply = () => fetchJsonResponse({ termId: "term-1", areas: AREAS });
  boundaryReply = () => fetchJsonResponse(BOUNDARIES);
  roster = ALL;
  installFetchMock(async (input: RequestInfo | URL) => {
    const { pathname, searchParams } = new URL(String(input), "http://localhost");
    requests.push(pathname);
    if (pathname === COVERAGE_PATH) return coverageReply();
    if (pathname === boundaryPath) return boundaryReply();
    if (pathname === "/api/committee/memberSearch") {
      return fetchJsonResponse({ hits: [HIT, PENDING_HIT], truncated: false });
    }
    if (pathname === "/api/committee/roster") {
      if (searchParams.has("cursor")) return secondPage();
      return fetchJsonResponse({
        scope: {},
        filters: scopeFilters(),
        ...(roster === ALL
          ? { edRollups: ALL.slice(0, 2), nextCursor: 2 }
          : { edRollups: roster, nextCursor: null }),
        summary: summarizeEdRollups(roster),
      });
    }
    const id = /^\/api\/committee\/(\d+)\/detail$/.exec(pathname)?.[1];
    const found = ALL.find((r) => r.committeeListId === Number(id));
    if (!found) throw new Error(`unexpected fetch ${pathname}`);
    return fetchJsonResponse(detailFor(found));
  });
});

async function renderWorkspace(
  query: string,
  {
    role = PrivilegeLevel.Admin,
    boundaryFile = boundaryName,
    seeded = true,
  }: {
    role?: PrivilegeLevel;
    boundaryFile?: string | null;
    seeded?: boolean;
  } = {},
) {
  mockHistory.reset(query);
  const view = render(
    <GlobalContext.Provider
      value={{ actingPrivilege: role, setActingPrivilege: () => undefined }}
    >
      <CommitteeWorkspace
        termLabel="2024–2026"
        boundaryFile={boundaryFile}
        seed={
          seeded
            ? {
                grid: {
                  rollups: ALL,
                  summary: summarizeEdRollups(ALL),
                  filters: scopeFilters(),
                },
                detail: null,
              }
            : null
        }
      />
    </GlobalContext.Provider>,
  );
  // Lets the coverage or detail request finish.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return view;
}

const user = userEvent.setup();
const params = () => mockHistory.get().toString();
const back = () => act(() => mockHistory.back());
const viewSwitch = () => screen.queryByRole("group", { name: "View" });
const viewButton = (name: string) =>
  within(screen.getByRole("group", { name: "View" })).getByRole("button", { name });
const table = () => screen.getByRole("table", { name: "By town" });
const rowOf = (name: string | RegExp) => {
  const row = within(table()).getByRole("rowheader", { name }).closest("tr");
  if (!row) throw new Error(`no row ${String(name)}`);
  return row;
};
const openHeading = (name: string) =>
  screen.findByRole("heading", { level: 2, name });

describe("who can see the map", () => {
  it.each([
    ["the term has no boundary file", { boundaryFile: null }],
    ["the user is acting as a Leader", { role: PrivilegeLevel.Leader }],
  ])("shows the List, and no switch, when %s", async (_case, options) => {
    await renderWorkspace("view=map", options);
    expect(viewSwitch()).not.toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Committee list" })).toBeInTheDocument();
    expect(await openHeading("Greece · ED 1")).toBeInTheDocument();
    expect(requests).not.toContain(COVERAGE_PATH);
  });

  it("starts an Admin on the List, without asking for coverage", async () => {
    await renderWorkspace("");
    expect(viewButton("List")).toHaveAttribute("aria-pressed", "true");
    expect(await openHeading("Greece · ED 1")).toBeInTheDocument();
    expect(requests).not.toContain(COVERAGE_PATH);
  });
});

describe("what is open on the map", () => {
  it("opens nothing until something is picked", async () => {
    await renderWorkspace("view=map");
    expect(table()).toBeInTheDocument();
    expect(requests).toEqual([COVERAGE_PATH, boundaryPath]);
  });

  it("keeps the open committee through zooms, and Back undoes one zoom at a time", async () => {
    await renderWorkspace("view=map");
    await user.click(screen.getByRole("button", { name: "Map ED 6" }));
    await openHeading("Rochester · ED 6");

    await user.selectOptions(screen.getByLabelText("Town"), "GREECE");
    await user.selectOptions(screen.getByLabelText("Town"), "PENFIELD");
    expect(params()).toBe("view=map&committee=6&town=PENFIELD");
    expect(await openHeading("Rochester · ED 6")).toBeInTheDocument();

    back();
    expect(params()).toBe("view=map&committee=6&town=GREECE");
    back();
    expect(params()).toBe("view=map&committee=6");
    expect(await openHeading("Rochester · ED 6")).toBeInTheDocument();
    back();
    expect(params()).toBe("view=map");
    expect(table()).toBeVisible();
  });

  it("doesn't open a committee when zooming with nothing open", async () => {
    await renderWorkspace("view=map");
    await user.click(within(table()).getByRole("button", { name: "Penfield" }));
    expect(params()).toBe("view=map&town=PENFIELD");
    expect(requests).toEqual([COVERAGE_PATH, boundaryPath]);
  });

  it("says a linked committee wasn't found, above the towns, until one is opened", async () => {
    await renderWorkspace("view=map&committee=999");
    expect(screen.getByRole("heading", { name: "Committee not found" })).toBeVisible();
    expect(table()).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Map ED 6" }));
    await openHeading("Rochester · ED 6");
    expect(
      screen.queryByRole("heading", { name: "Committee not found" }),
    ).not.toBeInTheDocument();
  });

  it("clears the chosen empty area on a zoom", async () => {
    await renderWorkspace("view=map&emptyArea=2003");
    await user.selectOptions(screen.getByLabelText("Town"), "GREECE");
    expect(params()).toBe("view=map&town=GREECE");
  });

  it("closes with a button that puts focus back where the committee was opened", async () => {
    await renderWorkspace("view=map");
    const ed = screen.getByRole("button", { name: "Map ED 6" });
    await user.click(ed);
    await openHeading("Rochester · ED 6");
    expect(ed).toHaveFocus();
    expect(screen.getByText(/Leader: Sam Roe/, { selector: "p span" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Close and show towns" }));
    expect(params()).toBe("view=map");
    expect(table()).toBeVisible();
    expect(ed).toHaveFocus();
    back();
    expect(params()).toBe("view=map&committee=6");
  });

  it("puts focus on the towns when a linked committee is closed", async () => {
    await renderWorkspace("view=map&committee=6");
    await user.click(await screen.findByRole("button", { name: "Close and show towns" }));
    expect(screen.getByRole("heading", { name: "By town" })).toHaveFocus();
  });

  it("puts focus on the towns when the committee was opened from a shape", async () => {
    await renderWorkspace("view=map");
    await user.click(screen.getByTestId("shape-6"));
    await user.click(await screen.findByRole("button", { name: "Close and show towns" }));
    expect(screen.getByRole("heading", { name: "By town" })).toHaveFocus();
  });

  it("puts focus on the towns when the pane it was opened from is hidden", async () => {
    await renderWorkspace("view=map");
    const ed = screen.getByRole("button", { name: "Map ED 6" });
    await user.click(ed);
    const close = await screen.findByRole("button", { name: "Close and show towns" });
    // jsdom applies no CSS, so it would focus an element inside a hidden pane.
    jest.spyOn(ed, "focus").mockImplementation(() => undefined);
    await user.click(close);
    expect(screen.getByRole("heading", { name: "By town" })).toHaveFocus();
  });

  it("keeps the table's sorting while a committee is open", async () => {
    await renderWorkspace("view=map");
    await user.click(within(table()).getByRole("button", { name: /^Open seats/ }));
    await user.click(screen.getByRole("button", { name: "Map ED 6" }));
    await user.click(await screen.findByRole("button", { name: "Close and show towns" }));
    expect(
      within(table()).getByRole("columnheader", { name: /^Open seats/ }),
    ).toHaveAttribute("aria-sort", "descending");
  });
});

describe("the map's inputs", () => {
  it("passes every committee, the ones that match, and the zoom", async () => {
    await renderWorkspace("view=map&town=PENFIELD&ld=2");
    await user.click(screen.getByRole("button", { name: "Pending" }));
    const props = mockMapProps.mock.lastCall?.[0];
    expect(props).toMatchObject({
      boundaries: { status: "ready" },
      rollups: ALL,
      zoom: { town: "PENFIELD", ld: 2 },
      selectedCommitteeId: null,
      coverage: { status: "ready" },
    });
    expect([...(props?.matching ?? [])]).toEqual([2]);
  });
});

it("keeps marking coverage after a trip to the List", async () => {
  await renderWorkspace("view=map");
  expect(mockMapProps.mock.lastCall?.[0].markCoverage).toBe(false);
  act(() => mockMapProps.mock.lastCall?.[0].onMarkCoverageChange(true));
  await user.click(viewButton("List"));
  await user.click(viewButton("Map"));
  expect(mockMapProps.mock.lastCall?.[0].markCoverage).toBe(true);
});

describe("the area a report starts on", () => {
  it.each([
    ["nothing, for the whole county", "view=map", null],
    ["the zoomed town", "view=map&town=PENFIELD", { cityTown: "PENFIELD", legDistrict: null }],
    ["the zoomed LD", "view=map&town=ROCHESTER&ld=29", { cityTown: "ROCHESTER", legDistrict: 29 }],
    ["the open committee, over the zoom", "view=map&town=PENFIELD&committee=6", { cityTown: "ROCHESTER", legDistrict: 29 }],
  ])("is %s", async (_case, query, expected) => {
    await renderWorkspace(query);
    expect(mockReportScope).toHaveBeenLastCalledWith(expected);
  });
});

it("starts a report on a zoomed LD even when the filters match nothing in it", async () => {
  await renderWorkspace("view=map&ld=29");
  await user.click(screen.getByRole("button", { name: "Pending" }));
  expect(mockReportScope).toHaveBeenLastCalledWith({
    cityTown: "ROCHESTER",
    legDistrict: 29,
  });
});

describe("switching view", () => {
  it("shows the open committee in the List, loosening what hides it, in one step", async () => {
    await renderWorkspace("view=map&committee=6&town=GREECE");
    await user.click(screen.getByRole("button", { name: "Pending" }));
    const entries = mockHistory.length();
    await user.click(viewButton("List"));

    expect(params()).toBe("committee=6");
    expect(mockHistory.length()).toBe(entries + 1);
    expect(screen.getByRole("button", { name: "Pending" })).toHaveAttribute("aria-pressed", "false");
    const list = screen.getByRole("complementary", { name: "Committee list" });
    expect(list.querySelector('[data-committee-id="6"]')).toHaveAttribute("aria-current", "true");

    back();
    expect(params()).toBe("view=map&committee=6&town=GREECE&filter=pending");
  });

  it("scrolls the List to the open committee", async () => {
    const rect = jest
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return { top: this.dataset.committeeId === "6" ? 900 : 100 } as DOMRect;
      });
    try {
      await renderWorkspace("view=map&committee=6");
      await user.click(viewButton("List"));
      const row = document.querySelector('[data-committee-id="6"]');
      expect(row?.closest(".overflow-y-auto")?.scrollTop).toBe(800);
    } finally {
      rect.mockRestore();
    }
  });

  it("keeps the committee open when Back returns to a List whose filters hide it", async () => {
    await renderWorkspace("committee=6");
    await user.click(viewButton("Map"));
    await user.click(screen.getByRole("button", { name: "Missing weight" }));
    back();
    await waitFor(() =>
      expect(document.querySelector('[data-committee-id="6"]')).toHaveAttribute(
        "aria-current",
        "true",
      ),
    );
    expect(params()).toBe("committee=6");
  });

  it("keeps the zoom as the List's filter when nothing is open", async () => {
    await renderWorkspace("view=map&town=PENFIELD");
    await user.click(viewButton("List"));
    expect(params()).toBe("town=PENFIELD");
    expect(await openHeading("Penfield · ED 3")).toBeInTheDocument();
  });
});

describe("member search on the map", () => {
  it("returns to the map with the result open, in view and focused", async () => {
    await renderWorkspace("view=map&town=GREECE");
    const search = screen.getByRole("searchbox", { name: "Find a member by name" });
    await user.type(search, "robin");
    expect(screen.queryByRole("button", { name: "Map ED 6" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /Robin Madeup/ }));

    expect(search).toHaveValue("");
    expect(screen.getByRole("button", { name: "Map ED 6" })).toBeInTheDocument();
    expect(params()).toBe("view=map&committee=6");
    expect(await openHeading("Rochester · ED 6")).toHaveFocus();
  });

  it("returns to the map when the result is already open", async () => {
    await renderWorkspace("view=map&committee=6");
    const entries = mockHistory.length();
    await user.type(screen.getByRole("searchbox", { name: "Find a member by name" }), "robin");
    await user.click(await screen.findByRole("button", { name: /Robin Madeup/ }));
    expect(screen.getByRole("button", { name: "Map ED 6" })).toBeInTheDocument();
    expect(await openHeading("Rochester · ED 6")).toHaveFocus();
    expect(mockHistory.length()).toBe(entries);
  });

  it.each([
    ["another committee", "view=map&committee=3", 1],
    ["the committee already open", "view=map&committee=6", 0],
  ])("opens a pending result on Pending from %s", async (_from, query, added) => {
    await renderWorkspace(query);
    const entries = mockHistory.length();
    await user.type(screen.getByRole("searchbox", { name: "Find a member by name" }), "rob");
    await user.click(await screen.findByRole("button", { name: /Robbie Madeup/ }));
    expect(params()).toBe("view=map&committee=6&tab=pending");
    expect(screen.getByRole("tab", { name: "Pending", selected: true })).toBeInTheDocument();
    expect(mockHistory.length()).toBe(entries + added);
  });

  it("closes the results when Map is pressed again", async () => {
    await renderWorkspace("view=map");
    await user.type(screen.getByRole("searchbox", { name: "Find a member by name" }), "robin");
    await user.click(viewButton("Map"));
    expect(screen.getByRole("button", { name: "Map ED 6" })).toBeInTheDocument();
  });
});

describe("by-town table", () => {
  it("shows no totals while some committees are still loading", async () => {
    secondPage = () => new Promise(() => undefined);
    await renderWorkspace("view=map", { seeded: false });
    expect(screen.getByText("Loading counts by town…")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows no totals when some committees failed to load", async () => {
    secondPage = async () => fetchJsonResponse({ error: "x" }, 500);
    await renderWorkspace("view=map", { seeded: false });
    expect(await screen.findByText(/some didn't load/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows counts, coverage in words, and totals that match the header", async () => {
    await renderWorkspace("view=map");
    expect(rowOf(/^Greece/)).toHaveTextContent("LD 1 · Leader: Pat Doe");
    expect(rowOf(/^Penfield/)).toHaveTextContent("LD 2 · Leader invited");
    expect(rowOf(/Rochester/)).toHaveTextContent("2 LDs1 of 261 of 2");
    expect(rowOf("Total")).toHaveTextContent("Total2 of 5141 of 5");
    expect(screen.getByText(/5 committees/)).toBeInTheDocument();
    expect(screen.getByText(/14 open seats/)).toBeInTheDocument();
  });

  it("isn't changed by the filters", async () => {
    await renderWorkspace("view=map&town=GREECE");
    await user.click(screen.getByRole("button", { name: "Pending" }));
    expect(rowOf("Total")).toHaveTextContent("Total2 of 5141 of 5");
  });

  it("opens a town's LDs and zooms by keyboard", async () => {
    await renderWorkspace("view=map");
    const expand = within(table()).getByRole("button", {
      name: "Rochester by legislative district",
    });
    expand.focus();
    await user.keyboard("{Enter}");
    expect(expand).toHaveAttribute("aria-expanded", "true");
    expect(rowOf(/LD 28/)).toHaveTextContent("No Leader");
    expect(rowOf(/LD 29/)).toHaveTextContent("Leader: Sam Roe");

    await user.tab();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(params()).toBe("view=map&town=ROCHESTER&ld=28");
    await user.keyboard("{Enter}");
    expect(params()).toBe("view=map&town=ROCHESTER");
  });

  it("keeps the LD row, and its focus, when zooming out from a linked LD", async () => {
    await renderWorkspace("view=map&town=ROCHESTER&ld=28");
    const ld = within(table()).getByRole("button", { name: "LD 28" });
    ld.focus();
    await user.keyboard("{Enter}");
    expect(params()).toBe("view=map&town=ROCHESTER");
    expect(ld).toHaveFocus();
  });

  it("zooms out in one press from a town and its only LD", async () => {
    await renderWorkspace("view=map&town=GREECE&ld=1");
    const greece = within(table()).getByRole("button", { name: "Greece" });
    expect(rowOf(/^Greece/)).toHaveClass("bg-blue-50");
    expect(greece).toHaveAttribute("aria-pressed", "true");
    expect(greece).toHaveClass("font-semibold");
    await user.click(greece);
    expect(params()).toBe("view=map");
    expect(greece).toHaveAttribute("aria-pressed", "false");
  });

  it("highlights the town of an only LD picked without a town", async () => {
    await renderWorkspace("view=map");
    await user.selectOptions(screen.getByLabelText("Legislative district"), "2");
    expect(params()).toBe("view=map&ld=2");
    expect(rowOf(/^Penfield/)).toHaveClass("bg-blue-50");
    await user.click(within(table()).getByRole("button", { name: "Penfield" }));
    expect(params()).toBe("view=map");
  });

  it("expands to an LD picked without a town, even in a town collapsed before", async () => {
    await renderWorkspace("view=map&town=ROCHESTER&ld=29");
    await user.click(
      within(table()).getByRole("button", { name: "Rochester by legislative district" }),
    );
    expect(within(table()).queryByRole("button", { name: "LD 29" })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Town"), "");
    await user.selectOptions(screen.getByLabelText("Legislative district"), "28");

    expect(params()).toBe("view=map&ld=28");
    const ld = within(table()).getByRole("button", { name: "LD 28" });
    expect(ld).toHaveAttribute("aria-pressed", "true");
    expect(rowOf(/LD 28/)).toHaveClass("bg-blue-50");
    expect(rowOf(/LD 29/)).not.toHaveClass("bg-blue-50");
    expect(rowOf(/2 LDs/)).not.toHaveClass("bg-blue-50");

    await user.click(ld);
    expect(params()).toBe("view=map");
    expect(ld).toHaveFocus();
  });

  it.each([
    ["Map", true],
    ["Summary", false],
  ])("keeps its sort and expanded towns from %s to the List and back", async (name, desktop) => {
    setViewport(desktop);
    await renderWorkspace("view=map");
    await user.click(within(table()).getByRole("button", { name: /^Open seats/ }));
    await user.click(
      within(table()).getByRole("button", { name: "Rochester by legislative district" }),
    );
    await user.click(viewButton("List"));
    expect(screen.queryByRole("table", { name: "By town" })).not.toBeInTheDocument();
    await user.click(viewButton(name));
    expect(
      within(table()).getByRole("columnheader", { name: /^Open seats/ }),
    ).toHaveAttribute("aria-sort", "descending");
    expect(rowOf(/LD 28/)).toBeInTheDocument();
  });

  it("says coverage failed, never 'No Leader', until Retry works", async () => {
    coverageReply = () => fetchJsonResponse({ error: "Internal server error" }, 500);
    await renderWorkspace("view=map&town=ROCHESTER&ld=28");
    const alert = await screen.findByRole("alert");
    expect(table()).not.toHaveTextContent("No Leader");
    expect(rowOf(/^Greece/)).toHaveTextContent("Leader not loaded");
    expect(rowOf("Total")).toHaveTextContent("Not known");

    coverageReply = () => fetchJsonResponse({ termId: "term-1", areas: AREAS });
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(rowOf(/LD 28/)).toHaveTextContent("No Leader"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "By town" })).toHaveFocus();
  });

  it("treats a reply it can't read as failed", async () => {
    coverageReply = () => fetchJsonResponse({ termId: "term-1", areas: [{}] });
    await renderWorkspace("view=map");
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load");
  });
});

describe("links to the Users page", () => {
  const areaLinks = () => within(table()).queryAllByRole("link");

  it("offers to assign a Leader only where there is none, and links an invited area to its invites", async () => {
    await renderWorkspace("view=map&town=ROCHESTER");
    expect(areaLinks()).toHaveLength(2);
    expect(
      within(rowOf(/LD 28/)).getByRole("link", { name: "Assign a Leader to Rochester LD 28" }),
    ).toHaveAttribute("href", "/admin/users?town=ROCHESTER&ld=28");
    expect(
      within(rowOf(/^Penfield/)).getByRole("link", {
        name: "Leader invited (open invites for Penfield LD 2)",
      }),
    ).toHaveAttribute("href", "/admin/users?town=PENFIELD&ld=2&invites=open");
  });

  it("is reached with Tab after the LD's own button", async () => {
    await renderWorkspace("view=map&town=ROCHESTER");
    within(table()).getByRole("button", { name: "LD 28" }).focus();
    await user.tab();
    expect(screen.getByRole("link", { name: "Assign a Leader to Rochester LD 28" })).toHaveFocus();
  });

  it.each([
    ["no Leader", 5, "Assign a Leader to Rochester LD 28", "/admin/users?town=ROCHESTER&ld=28"],
    [
      "an open invite",
      3,
      "Leader invited (open invites for Penfield LD 2)",
      "/admin/users?town=PENFIELD&ld=2&invites=open",
    ],
  ])("is above an open committee whose area has %s", async (_case, id, name, href) => {
    await renderWorkspace(`view=map&committee=${id}`);
    const close = await screen.findByRole("button", { name: "Close and show towns" });
    const bar = close.parentElement?.parentElement;
    if (!bar) throw new Error("no bar");
    expect(within(bar).getByRole("link", { name })).toHaveAttribute("href", href);
  });

  it("is not above an open committee whose area has a Leader", async () => {
    await renderWorkspace("view=map&committee=6");
    await openHeading("Rochester · ED 6");
    expect(screen.queryByRole("link", { name: /Rochester LD 29/ })).not.toBeInTheDocument();
  });

  it("is missing while coverage loads, when it failed, and for an area it leaves out", async () => {
    coverageReply = () => new Promise<never>(() => undefined) as never;
    const loading = await renderWorkspace("view=map&town=ROCHESTER");
    expect(areaLinks()).toHaveLength(0);
    loading.unmount();

    coverageReply = () => fetchJsonResponse({ error: "x" }, 500);
    const failed = await renderWorkspace("view=map&town=ROCHESTER");
    await screen.findByRole("alert");
    expect(areaLinks()).toHaveLength(0);
    failed.unmount();

    coverageReply = () => fetchJsonResponse({ termId: "term-1", areas: [] });
    await renderWorkspace("view=map&town=ROCHESTER");
    expect(rowOf(/LD 28/)).toHaveTextContent("Leader not known");
    expect(areaLinks()).toHaveLength(0);
  });

  it("shows the new Leader on coming back to the town after assigning one", async () => {
    const before = await renderWorkspace("view=map&town=ROCHESTER&ld=28");
    expect(rowOf(/LD 28/)).toHaveTextContent("No Leader");
    before.unmount();

    coverageReply = () =>
      fetchJsonResponse({
        termId: "term-1",
        areas: AREAS.map((a) =>
          a.legDistrict === 28 ? { ...a, state: "hasLeader", leaders: ["Alex Poe"] } : a,
        ),
      });
    // The Users page's link back names only the town.
    await renderWorkspace("view=map&town=ROCHESTER");
    expect(rowOf(/LD 28/)).toHaveTextContent("Leader: Alex Poe");
    expect(within(rowOf(/LD 28/)).queryByRole("link")).not.toBeInTheDocument();
  });
});

const emptyAreas = () =>
  screen.getByRole("region", { name: "Connected empty areas" });
const areaButton = () =>
  within(emptyAreas()).findByRole("button", { name: /^2 empty committees/ });

describe("connected empty areas", () => {
  it("lists an area's towns and coverage, whatever the filters", async () => {
    await renderWorkspace("view=map&town=GREECE");
    await user.click(screen.getByRole("button", { name: "Pending" }));
    expect(await areaButton()).toHaveAccessibleName(
      "2 empty committees Penfield 1, Rochester 1",
    );
    expect(emptyAreas()).toHaveTextContent(
      "No Leader in 1 of 2 areas · Leader invited in 1 of 2",
    );
    expect(emptyAreas()).not.toHaveTextContent("no empty neighbor");
  });

  it("outlines the area picked, and Back returns to the earlier zoom", async () => {
    await renderWorkspace("view=map&town=GREECE&committee=6");
    await user.click(await screen.findByRole("button", { name: "Close and show towns" }));
    (await areaButton()).focus();
    await user.keyboard("{Enter}");
    expect(params()).toBe("view=map&emptyArea=2003");
    expect(mockMapProps.mock.lastCall?.[0]).toMatchObject({
      zoom: { town: null, ld: null },
      outlinedEds: new Set([2003, 28005]),
    });
    expect(await areaButton()).toHaveAttribute("aria-pressed", "true");
    back();
    expect(params()).toBe("view=map&town=GREECE");
    expect(mockMapProps.mock.lastCall?.[0].outlinedEds).toBeUndefined();
  });

  it("zooms out when the chosen area is picked again", async () => {
    await renderWorkspace("view=map&emptyArea=28005");
    const button = await areaButton();
    expect(button).toHaveAttribute("aria-pressed", "true");
    await user.click(button);
    expect(params()).toBe("view=map");
  });

  it.each([
    ["has a seat filled", "29006"],
    ["isn't a committee", "77777"],
  ])("clears an area whose ED %s", async (_case, code) => {
    await renderWorkspace(`view=map&emptyArea=${code}`);
    await waitFor(() => expect(params()).toBe("view=map"));
    expect(mockHistory.length()).toBe(1);
  });

  it("opens a committee by keyboard, and closing it returns there", async () => {
    await renderWorkspace("view=map");
    await areaButton();
    within(emptyAreas())
      .getByRole("button", { name: /^List the committees: 2 empty/ })
      .focus();
    await user.keyboard("{Enter}");
    within(emptyAreas()).getByRole("button", { name: "ED 5, Rochester LD 28" }).focus();
    await user.keyboard("{Enter}");
    expect(await openHeading("Rochester · ED 5")).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Close and show towns" }));
    expect(
      within(emptyAreas()).getByRole("button", { name: "ED 5, Rochester LD 28" }),
    ).toHaveFocus();
  });

  it("links each district without a Leader to the Users page once expanded", async () => {
    await renderWorkspace("view=map");
    await areaButton();
    expect(within(emptyAreas()).queryAllByRole("link")).toHaveLength(0);
    await user.click(
      within(emptyAreas()).getByRole("button", { name: /^List the committees/ }),
    );
    expect(
      within(emptyAreas()).getByRole("link", { name: "Assign a Leader to Rochester LD 28" }),
    ).toHaveAttribute("href", "/admin/users?town=ROCHESTER&ld=28");
    expect(
      within(emptyAreas()).getByRole("link", {
        name: "Leader invited (open invites for Penfield LD 2)",
      }),
    ).toHaveAttribute("href", "/admin/users?town=PENFIELD&ld=2&invites=open");
  });

  it("stays expanded after a trip to the List", async () => {
    await renderWorkspace("view=map");
    await areaButton();
    await user.click(
      within(emptyAreas()).getByRole("button", { name: /^List the committees/ }),
    );
    await user.click(viewButton("List"));
    await user.click(viewButton("Map"));
    expect(
      within(emptyAreas()).getByRole("button", { name: "ED 5, Rochester LD 28" }),
    ).toBeInTheDocument();
    expect(requests.filter((path) => path === boundaryPath)).toHaveLength(1);
  });

  it("follows the grid when a seat is filled, without loading the page again", async () => {
    await renderWorkspace("view=map&emptyArea=28005&committee=5");
    await openHeading("Rochester · ED 5");
    roster = ALL.map((r) => (r.committeeListId === 5 ? { ...r, filled: 1 } : r));
    await act(async () => {
      mockRefresh.mock.lastCall?.[0]();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await user.click(screen.getByRole("button", { name: "Close and show towns" }));
    await waitFor(() =>
      expect(emptyAreas()).toHaveTextContent("1 with no empty neighbor"),
    );
    expect(emptyAreas()).not.toHaveTextContent("2 empty committees");
    expect(params()).toBe("view=map");
  });

  it("offers Retry when the boundary file doesn't load, and keeps the chosen area", async () => {
    boundaryReply = () => fetchJsonResponse({ error: "Not found" }, 404);
    await renderWorkspace("view=map&emptyArea=2003");
    const alert = await within(emptyAreas()).findByRole("alert");
    expect(table()).toBeInTheDocument();
    expect(params()).toBe("view=map&emptyArea=2003");
    boundaryReply = () => fetchJsonResponse(BOUNDARIES);
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await areaButton()).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Connected empty areas" })).toHaveFocus();
  });

  it("isn't loaded for the List", async () => {
    await renderWorkspace("");
    expect(requests).not.toContain(boundaryPath);
  });
});

describe("below md", () => {
  beforeEach(() => setViewport(false));

  it("links an area with no Leader to the Users page from the Summary", async () => {
    await renderWorkspace("view=map&town=ROCHESTER");
    expect(
      within(table()).getByRole("link", { name: "Assign a Leader to Rochester LD 28" }),
    ).toHaveAttribute("href", "/admin/users?town=ROCHESTER&ld=28");
  });

  it("expands an area from its name, with no map to zoom, and returns focus", async () => {
    await renderWorkspace("view=map");
    const button = await areaButton();
    expect(button).not.toHaveAttribute("aria-pressed");
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(params()).toBe("view=map");
    const ed = within(emptyAreas()).getByRole("button", { name: "ED 3, Penfield LD 2" });
    await user.click(ed);
    await openHeading("Penfield · ED 3");
    await user.click(screen.getByRole("button", { name: "Back to committees" }));
    expect(ed).toHaveFocus();
  });

  it("shows the table as a Summary, and draws no map", async () => {
    await renderWorkspace("view=map");
    expect(viewButton("Summary")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("table", { name: "By town" })).toHaveLength(1);
    expect(mockMapProps).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Town")).not.toBeInTheDocument();
  });

  it("opens the List at the town picked, and Back returns", async () => {
    await renderWorkspace("view=map");
    await user.click(within(table()).getByRole("button", { name: "Penfield" }));
    expect(params()).toBe("town=PENFIELD");
    expect(viewButton("List")).toHaveFocus();
    back();
    expect(params()).toBe("view=map");
  });

  it("shows every committee in the town picked, whatever filters the List had", async () => {
    await renderWorkspace("");
    await user.click(screen.getByRole("button", { name: "Pending" }));
    await user.click(viewButton("Summary"));
    await user.click(within(table()).getByRole("button", { name: "Penfield" }));
    expect(document.querySelector('[data-committee-id="3"]')).toBeInTheDocument();
  });

  it("returns focus to the member search that opened the committee", async () => {
    await renderWorkspace("view=map");
    const search = screen.getByRole("searchbox", { name: "Find a member by name" });
    await user.type(search, "robin");
    await user.click(await screen.findByRole("button", { name: /Robin Madeup/ }));
    expect(await openHeading("Rochester · ED 6")).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Back to committees" }));
    expect(params()).toBe("view=map");
    expect(search).toHaveFocus();
  });

  it("returns focus to the switch when the committee came from a link", async () => {
    await renderWorkspace("view=map&committee=6");
    await user.click(await screen.findByRole("button", { name: "Back to committees" }));
    expect(viewButton("Summary")).toHaveFocus();
  });
});

describe("the streets switch", () => {
  const streetsSwitch = () => screen.queryByRole("switch", { name: /Show streets/ });
  const streetsFor = () => mockMapProps.mock.lastCall?.[0].streetsFor;
  const streetsUrl = process.env.NEXT_PUBLIC_STREETS_URL;
  beforeEach(() => {
    window.localStorage.clear();
    process.env.NEXT_PUBLIC_STREETS_URL = "/streets";
  });
  afterEach(() => {
    if (streetsUrl === undefined) delete process.env.NEXT_PUBLIC_STREETS_URL;
    else process.env.NEXT_PUBLIC_STREETS_URL = streetsUrl;
  });

  it.each([PrivilegeLevel.Admin, PrivilegeLevel.Leader])(
    "isn't there for a Developer acting as %s, even if they left it on",
    async (role) => {
      window.localStorage.setItem("committeeMap.streets", "on");
      await renderWorkspace("view=map", { role });
      expect(streetsSwitch()).not.toBeInTheDocument();
      if (role === PrivilegeLevel.Admin) expect(streetsFor()).toBeNull();
      else expect(mockMapProps).not.toHaveBeenCalled();
    },
  );

  it("isn't there on a site with no street files", async () => {
    delete process.env.NEXT_PUBLIC_STREETS_URL;
    await renderWorkspace("view=map", { role: PrivilegeLevel.Developer });
    expect(viewSwitch()).toBeInTheDocument();
    expect(streetsSwitch()).not.toBeInTheDocument();
  });

  it("starts off, and is remembered once on", async () => {
    const first = await renderWorkspace("view=map", { role: PrivilegeLevel.Developer });
    expect(streetsSwitch()).not.toBeChecked();
    expect(streetsFor()).toBeNull();
    await user.click(screen.getByRole("switch", { name: /Show streets/ }));
    expect(streetsFor()).toBe(boundaryName);
    first.unmount();
    await renderWorkspace("view=map", { role: PrivilegeLevel.Developer });
    expect(streetsSwitch()).toBeChecked();
    expect(streetsFor()).toBe(boundaryName);
  });

  it("draws the map on a phone too, in place of the summary", async () => {
    setViewport(false);
    await renderWorkspace("view=map", { role: PrivilegeLevel.Developer });
    expect(mockMapProps).not.toHaveBeenCalled();
    await user.click(screen.getByRole("switch", { name: /Show streets/ }));
    expect(streetsFor()).toBe(boundaryName);
  });
});
