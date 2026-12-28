/**
 * Propose or add a voter from their details on the Voters page (ui-makeover/21):
 * who is offered it, the workspace's drawer opened at Review with the voter's own
 * ED, and what the page shows once it's done.
 */
import { calendarDateSchema } from "@voter-file-tool/shared-validators";
import React from "react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { PrivilegeLevel } from "@prisma/client";
import { RecordsList } from "~/app/recordsearch/RecordsList";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { toast } from "~/components/ui/use-toast";
import { clearSavedRecordSearch } from "~/lib/savedRecordSearch";
import { withVoterPlaced, type RecordSearchResult } from "~/lib/recordSearch";
import type { CommitteeDetailResponse } from "~/lib/validations/committee";
import {
  createMockDropdownLists,
  renderWithVoterSearchProvider,
} from "../../utils/searchTestUtils";
import { createMockVoterRecord } from "../../utils/testUtils";
import {
  fetchJsonResponse,
  installFetchMock,
} from "../../utils/mocks";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("next-auth/react", () => ({
  useSession: () => ({
    status: "authenticated",
    data: { user: { privilegeLevel: "Admin" } },
  }),
}));
jest.mock("~/components/ui/use-toast", () => ({
  toast: jest.fn(),
  useToast: () => ({ toast: jest.fn() }),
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

const ED6 = {
  committeeListId: 42,
  cityTown: "ROCHESTER",
  legDistrict: 17,
  electionDistrict: 6,
};
const ED7 = { ...ED6, committeeListId: 43, electionDistrict: 7 };

const voter = (
  n: number,
  patch: Partial<RecordSearchResult> = {},
): RecordSearchResult => ({
  ...createMockVoterRecord({
    VRCNUM: `TEST${n}`,
    firstName: "ALEX",
    middleInitial: null,
    lastName: `SAMPLE${n}`,
    suffixName: null,
    electionDistrict: 6,
    telephone: null,
    email: null,
  }),
  homeCommittee: { ...ED6, openSeats: 2 },
  ...patch,
});

const DETAIL: CommitteeDetailResponse = {
  committee: {
    ...ED6,
    assemblyDistrict: "137",
    termId: "term-1",
    ltedWeight: null,
  },
  term: {
    id: "term-1",
    label: "2024–2026",
    startDate: calendarDateSchema.parse("2024-01-01"),
    endDate: calendarDateSchema.parse("2026-12-31"),
  },
  maxSeatsPerLted: 4,
  requireAssemblyDistrictMatch: true,
  rollup: {
    ...ED6,
    filled: 2,
    totalSeats: 4,
    unassignedCount: 0,
    pendingCount: 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
  },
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
const PREFLIGHT = {
  eligible: true,
  hardStops: [],
  warnings: [],
  snapshot: {
    voter: {
      voterRecordId: "TEST1",
      name: "Alex Sample1",
      homeCityTown: "ROCHESTER",
      homeElectionDistrict: 6,
      homeAssemblyDistrict: "137",
      party: "DEM",
    },
    lted: {
      cityTown: "ROCHESTER",
      legDistrict: 17,
      electionDistrict: 6,
      assemblyDistrict: "137",
    },
    committee: { activeMemberCount: 2, maxSeatsPerLted: 4 },
    warningState: "NONE",
  },
};

type Reply = { body: unknown; status?: number; gate?: Promise<void> };
const DETAIL_PATH = "/api/committee/42/detail";

async function search(
  records: RecordSearchResult[],
  acting: PrivilegeLevel = PrivilegeLevel.Leader,
  replies: Record<string, Reply[]> = {},
) {
  const routes: Record<string, Reply[]> = {
    "/api/fetchFilteredData": [
      { body: { data: records, totalRecords: records.length } },
    ],
    [DETAIL_PATH]: [{ body: DETAIL }],
    "/api/committee/eligibility": [{ body: PREFLIGHT }],
    "/api/committee/requestAdd": [{ body: { success: true }, status: 201 }],
    "/api/committee/add": [{ body: { success: true } }],
    "/api/meetings": [{ body: { meetings: [] } }],
    ...replies,
  };
  const fetchMock = installFetchMock(async (input) => {
    const { pathname } = new URL(String(input), "http://localhost");
    const queue = routes[pathname];
    if (!queue?.length) throw new Error(`unexpected fetch ${pathname}`);
    const reply = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (reply.gate) await reply.gate;
    return fetchJsonResponse(reply.body, reply.status);
  });
  renderWithVoterSearchProvider(
    <GlobalContext.Provider
      value={{ actingPrivilege: acting, setActingPrivilege: jest.fn() }}
    >
      <RecordsList dropdownList={createMockDropdownLists()} />
    </GlobalContext.Provider>,
  );
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Last name"), "Sample");
  await user.click(screen.getByRole("button", { name: "Search" }));
  await screen.findByText(/^[\d,]+ voters?/);
  const sent = (path: string) =>
    fetchMock.mock.calls
      .filter(([input]) => String(input) === path)
      .map(([, init]) => JSON.parse(String(init?.body)) as unknown);
  return { user, sent, fetchMock };
}

type User = ReturnType<typeof userEvent.setup>;
const action = () => screen.queryByRole("button", { name: /^(Propose|Add)/ });
const drawer = (name: string) => screen.findByRole("dialog", { name });
/** Review and Membership details, up to Confirm. */
async function continueToConfirm(user: User, dialog: HTMLElement) {
  for (let i = 0; i < 2; i++) {
    const next = await within(dialog).findByRole("button", { name: "Continue" });
    await waitFor(() => expect(next).toBeEnabled());
    await user.click(next);
  }
}
const lastToast = () => jest.mocked(toast).mock.calls.at(-1)?.[0];
/** The `href` of the toast's link. */
const toastHref = () => {
  const action = lastToast()?.action as unknown as React.ReactElement<{
    children: React.ReactElement<{ href: string }>;
  }>;
  return action.props.children.props.href;
};

beforeEach(() => {
  clearSavedRecordSearch();
  mockDesktop = true;
  jest.mocked(toast).mockClear();
  window.localStorage.clear();
});

describe("who is offered it", () => {
  it.each([
    [PrivilegeLevel.Leader, "Propose for ED 6"],
    [PrivilegeLevel.Admin, "Add to ED 6"],
  ])("%s: %s", async (role, name) => {
    await search([voter(1)], role);
    expect(screen.getByRole("button", { name })).toBeEnabled();
  });

  it("not to acting roles below Leader", async () => {
    await search([voter(1)], PrivilegeLevel.RequestAccess);
    expect(action()).not.toBeInTheDocument();
  });

  it.each<[string, Partial<RecordSearchResult>]>([
    ["out of the Leader's area", { homeCommittee: undefined }],
    ["a member of their ED", { activeCommittee: ED6 }],
    ["a member elsewhere", { activeCommittee: ED7 }],
    ["pending elsewhere", { pendingCommittees: [ED7] }],
  ])("not for a voter %s", async (_label, patch) => {
    await search([voter(1, patch)]);
    expect(action()).not.toBeInTheDocument();
  });

  it("links a pending voter to their ED's Pending tab instead", async () => {
    await search([voter(1, { pendingCommittees: [ED6] })]);
    expect(action()).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pending for ED 6" })).toHaveAttribute(
      "href",
      "/committees?committee=42&tab=pending",
    );
    expect(screen.queryByText(/Their ED's committee/)).not.toBeInTheDocument();
  });

  it("is disabled with the reason when the ED has no open seat", async () => {
    await search([voter(1, { homeCommittee: { ...ED6, openSeats: 0 } })]);
    expect(action()).toBeDisabled();
    expect(action()).toHaveAccessibleDescription("ED 6 has no open seat");
  });
});

describe("Leader", () => {
  it("proposes the voter for their own ED, starting at Review, and then sees them pending", async () => {
    const { user, sent } = await search([voter(1), voter(2)]);
    await user.click(action()!);

    const dialog = await drawer("Submit candidate");
    expect(dialog).toHaveTextContent("ROCHESTER · LD 17 · ED 6");
    expect(dialog).toHaveTextContent("Step 1 of 3");
    expect(dialog).toHaveTextContent("ID TEST1");
    expect(within(dialog).queryByRole("button", { name: "Back" })).toBeNull();
    await continueToConfirm(user, dialog);
    await user.click(
      within(dialog).getByRole("button", { name: "Submit candidate" }),
    );

    const pending = await screen.findByRole("link", { name: "Pending for ED 6" });
    expect(sent("/api/committee/requestAdd")).toEqual([
      {
        cityTown: "ROCHESTER",
        legDistrict: 17,
        electionDistrict: 6,
        addMemberId: "TEST1",
      },
    ]);
    expect(lastToast()?.title).toBe("Candidate submitted for ED 6");
    expect(toastHref()).toBe("/committees?committee=42&tab=pending");
    expect(action()).not.toBeInTheDocument();
    await waitFor(() => expect(pending).toHaveFocus());
  });

  it("stays pending when a restored search's refresh was read before the proposal", async () => {
    let answer: () => void = () => undefined;
    const body = { data: [voter(1)], totalRecords: 1 };
    const { user, sent } = await search([], PrivilegeLevel.Leader, {
      "/api/fetchFilteredData": [
        { body },
        { body, gate: new Promise((resolve) => (answer = resolve)) },
      ],
    });
    // Back to this entry, with Voters open.
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() =>
      expect(sent("/api/fetchFilteredData")).toHaveLength(2),
    );
    await user.click(action()!);
    const dialog = await drawer("Submit candidate");
    await continueToConfirm(user, dialog);
    await user.click(
      within(dialog).getByRole("button", { name: "Submit candidate" }),
    );
    await screen.findByRole("link", { name: "Pending for ED 6" });
    await act(async () => {
      answer();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(
      screen.getByRole("link", { name: "Pending for ED 6" }),
    ).toBeInTheDocument();
  });

  it("Cancel closes the drawer and returns to the button", async () => {
    const { user } = await search([voter(1)]);
    await user.click(action()!);
    await user.click(
      within(await drawer("Submit candidate")).getByRole("button", {
        name: "Cancel",
      }),
    );
    await waitFor(() => expect(action()).toHaveFocus());
  });

  it("stops at Review when the voter has joined the committee since the search", async () => {
    const { user } = await search([voter(1)], PrivilegeLevel.Leader, {
      [DETAIL_PATH]: [
        {
          body: {
            ...DETAIL,
            rows: [
              {
                ...ED6,
                seatNumber: 1,
                isPetitioned: false,
                weight: null,
                occupant: {
                  VRCNUM: "TEST1",
                  firstName: "Alex",
                  middleInitial: null,
                  lastName: "Sample1",
                  suffixName: null,
                  membershipType: "APPOINTED",
                },
              },
            ],
          },
        },
      ],
    });
    await user.click(action()!);
    const dialog = await drawer("Submit candidate");
    expect(await within(dialog).findByText("Already on this committee")).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("says when the committee can't be loaded, and can try again", async () => {
    const { user } = await search([voter(1)], PrivilegeLevel.Leader, {
      [DETAIL_PATH]: [{ body: { error: "x" }, status: 500 }, { body: DETAIL }],
    });
    await user.click(action()!);
    expect(await screen.findByText("Couldn't load ED 6. Try again.")).toBeVisible();
    await user.click(action()!);
    await drawer("Submit candidate");
    expect(screen.queryByText(/Couldn't load/)).not.toBeInTheDocument();
  });

  it("doesn't open for a voter the user has moved on from", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { user } = await search([voter(1), voter(2)], PrivilegeLevel.Leader, {
      [DETAIL_PATH]: [{ body: DETAIL, gate }],
    });
    await user.click(action()!);
    expect(action()).toHaveAttribute("aria-busy", "true");
    await user.click(screen.getByRole("button", { name: /SAMPLE2/ }));
    await act(async () => {
      release();
      await gate;
    });
    expect(action()).not.toHaveAttribute("aria-busy");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("doesn't open over the results of a new search", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { user } = await search([voter(1)], PrivilegeLevel.Leader, {
      [DETAIL_PATH]: [{ body: DETAIL, gate }],
    });
    await user.click(action()!);
    // Finds the same voter, so the selection alone doesn't change.
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(action()).toBeInTheDocument());
    await act(async () => {
      release();
      await gate;
    });
    expect(action()).not.toHaveAttribute("aria-busy");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("on a phone, opens over the voter's sheet and survives turning it sideways", async () => {
    mockDesktop = false;
    const { user } = await search([voter(1)]);
    await user.click(screen.getByRole("button", { name: /SAMPLE1/ }));
    await user.click(action()!);
    const dialog = await drawer("Submit candidate");
    await continueToConfirm(user, dialog);
    act(() => {
      mockDesktop = true;
      mockWidthListeners.forEach((listener) => listener());
    });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Step 3 of 3");
  });
});

describe("Admin", () => {
  it("can't override a committee that filled up since the search", async () => {
    const { user } = await search([voter(1)], PrivilegeLevel.Admin, {
      [DETAIL_PATH]: [
        { body: { ...DETAIL, rollup: { ...DETAIL.rollup, filled: 4 } } },
      ],
      "/api/committee/eligibility": [
        { body: { ...PREFLIGHT, eligible: false, hardStops: ["CAPACITY"] } },
      ],
    });
    await user.click(action()!);
    const dialog = await drawer("Add member");
    expect(await within(dialog).findByText(/full|capacity/i)).toBeVisible();
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("adds the voter with the meeting picker, then shows them as a member", async () => {
    const { user, sent } = await search([voter(1), voter(2)], PrivilegeLevel.Admin);
    await user.click(action()!);
    const dialog = await drawer("Add member");
    const next = within(dialog).getByRole("button", { name: "Continue" });
    await waitFor(() => expect(next).toBeEnabled());
    await user.click(next);
    expect(
      await within(dialog).findByText("Meeting (optional)"),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Continue" }));
    await user.click(within(dialog).getByRole("button", { name: "Add member" }));

    const badge = await screen.findByRole("link", { name: /Committee member/ });
    expect(badge).toHaveAttribute("href", "/committees?committee=42&tab=roster");
    expect(sent("/api/committee/add")).toEqual([
      {
        cityTown: "ROCHESTER",
        legDistrict: 17,
        electionDistrict: 6,
        memberId: "TEST1",
        membershipType: "APPOINTED",
      },
    ]);
    expect(lastToast()?.title).toBe("Member added to ED 6");
    expect(toastHref()).toBe("/committees?committee=42&tab=roster");
  });
});

describe("withVoterPlaced", () => {
  it("a new member takes a seat from everyone in the ED and leaves its pending list", () => {
    const records = [
      voter(1, { pendingCommittees: [ED6, ED7] }),
      voter(2),
      voter(3, { homeCommittee: { ...ED7, openSeats: 2 } }),
    ];
    const [placed, neighbor, other] = withVoterPlaced(records, "TEST1", "seated");
    expect(placed).toMatchObject({
      activeCommittee: ED6,
      pendingCommittees: [ED7],
      homeCommittee: { openSeats: 1 },
    });
    expect(neighbor?.homeCommittee?.openSeats).toBe(1);
    expect(neighbor?.activeCommittee).toBeUndefined();
    expect(other).toBe(records[2]);
  });

  it("changes nothing when the results already have the new member", () => {
    const records = [voter(1, { activeCommittee: ED6 }), voter(2)];
    expect(withVoterPlaced(records, "TEST1", "seated")).toEqual(records);
  });

  it("a submission takes no seat", () => {
    const [placed, neighbor] = withVoterPlaced(
      [voter(1), voter(2)],
      "TEST1",
      "submitted",
    );
    expect(placed?.pendingCommittees).toEqual([ED6]);
    expect(placed?.homeCommittee?.openSeats).toBe(2);
    expect(neighbor?.pendingCommittees).toBeUndefined();
  });
});
