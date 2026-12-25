/**
 * Action drawer, add-member and submit-candidate flows (ticket 13, plan §8,
 * §12.2): candidate search and selection; eligible, warning, hard-stop,
 * retry and full-committee states; role-appropriate labels and endpoints;
 * server rejections keeping the drawer open; success closing it. Roles are
 * simulated through `actingPrivilege`. Cross-pane refresh and focus
 * restoration are covered with the workspace in
 * `CommitteeWorkspace.drawer.test.tsx`.
 */
import React from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { chooseSelectOption } from "~/__tests__/utils/chooseSelectOption";
import { PrivilegeLevel } from "@prisma/client";

import {
  cachedExitInstructions,
  resetExitInstructionsCache,
} from "~/app/committees/workspace/adapters";
import { CommitteeActionDrawer } from "~/app/committees/workspace/drawer/CommitteeActionDrawer";
import type {
  CandidateCommitteeRef,
  CommitteeAction,
} from "~/app/committees/workspace/committeeAction";
import type { CommitteeRef } from "~/lib/committees/committeeRef";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { toast } from "~/components/ui/use-toast";
import type { EligibilityPreflightResponse } from "~/lib/eligibilityPreflight";
import { hasPrivilegeFor } from "~/lib/utils";
import {
  fetchJsonResponse,
  installFetchMock,
  type FetchMockImpl,
} from "../../utils/mocks";
import type * as UtilsModule from "~/lib/utils";
import {
  MEMBER_EMAIL_MESSAGE,
  MEMBER_PHONE_MESSAGE,
  type CommitteeDetailResponse,
  type SeatRosterRow,
} from "~/lib/validations/committee";

const mockCapture = jest.fn<void, unknown[]>();
jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: (...args: unknown[]) => mockCapture(...args) },
}));
/** The properties of every `event` captured so far. */
const captured = (event: string) =>
  mockCapture.mock.calls.filter(([name]) => name === event).map(([, props]) => props);
/** The `outcome` of every `event` captured so far. */
const outcomes = (event: string) =>
  captured(event).map((props) =>
    props && typeof props === "object" && "outcome" in props ? props.outcome : undefined,
  );

jest.mock("~/components/providers/GlobalContext", () => {
  const { createContext } = jest.requireActual<typeof React>("react");
  return {
    GlobalContext: createContext({
      actingPrivilege: "Admin",
      setActingPrivilege: () => undefined,
    }),
  };
});

jest.mock("~/components/ui/use-toast", () => ({
  toast: jest.fn(),
  useToast: () => ({ toast: jest.fn() }),
}));

// --- Fixtures -------------------------------------------------------------------

const COMMITTEE_REF: CommitteeRef = {
  committeeListId: 7,
  cityTown: "GREECE",
  legDistrict: 1,
  electionDistrict: 5,
};
const REF: CandidateCommitteeRef = {
  ...COMMITTEE_REF,
  assemblyDistrict: "134",
};

const SEATED: SeatRosterRow = {
  ...COMMITTEE_REF,
  seatNumber: 1,
  isPetitioned: false,
  weight: null,
  occupant: {
    VRCNUM: "V-SEATED",
    firstName: "Sam",
    middleInitial: null,
    lastName: "Seated",
    suffixName: null,
    membershipType: "APPOINTED",
  },
};
const VACANT: SeatRosterRow = {
  ...COMMITTEE_REF,
  seatNumber: 2,
  isPetitioned: false,
  weight: null,
  occupant: null,
};

function detail({
  filled = 1,
  maxSeats = 4,
  requireAssemblyDistrictMatch = true,
}: {
  filled?: number;
  maxSeats?: number;
  requireAssemblyDistrictMatch?: boolean;
} = {}): CommitteeDetailResponse {
  return {
    committee: { ...REF, termId: "term-1", ltedWeight: null },
    term: {
      id: "term-1",
      label: "2024–2026",
      startDate: "2024-01-01T00:00:00.000Z",
      endDate: "2026-12-31T00:00:00.000Z",
    },
    maxSeatsPerLted: maxSeats,
    requireAssemblyDistrictMatch,
    rollup: {
      ...COMMITTEE_REF,
      filled,
      totalSeats: maxSeats,
      unassignedCount: 0,
      pendingCount: 0,
      designationWeight: null,
      missingWeightSeatNumbers: [],
    },
    rows: [SEATED, VACANT],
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

const JANE = {
  VRCNUM: "V-JANE",
  firstName: "Jane",
  middleInitial: null,
  lastName: "Doe",
  suffixName: null,
  houseNum: 12,
  street: "Main St",
  city: "GREECE",
  L_T: "1",
  electionDistrict: 5,
  party: "DEM",
};
const JANE_DIFFERENT_ED = { ...JANE, electionDistrict: 9 };
/** Already on this committee: not selectable. */
const SAM = {
  ...JANE,
  VRCNUM: "V-SEATED",
  firstName: "Sam",
  middleInitial: null,
  lastName: "Seated",
  suffixName: null,
};

function preflight(
  overrides: Partial<EligibilityPreflightResponse> = {},
): EligibilityPreflightResponse {
  return {
    eligible: true,
    hardStops: [],
    warnings: [],
    snapshot: {
      voter: {
        voterRecordId: "V-JANE",
        name: "Jane Doe",
        homeCityTown: "GREECE",
        homeElectionDistrict: 5,
        homeAssemblyDistrict: "134",
        party: "DEM",
      },
      lted: {
        cityTown: "GREECE",
        legDistrict: 1,
        electionDistrict: 5,
        assemblyDistrict: "134",
      },
      committee: { activeMemberCount: 1, maxSeatsPerLted: 4 },
      warningState: "NONE",
    },
    ...overrides,
  };
}

/** `gate`: the reply waits for it (to observe a request in flight). */
type Reply = { body: unknown; status?: number; gate?: Promise<void> };
type FetchMock = ReturnType<typeof installFetchMock>;

/** Endpoint → queued replies (the last one repeats). */
function serve(routes: Record<string, Reply[]>): FetchMock {
  return installFetchMock(async (input) => {
    const { pathname } = new URL(String(input), "http://localhost");
    const queue = routes[pathname];
    if (!queue?.length) throw new Error(`unexpected fetch ${pathname}`);
    const reply = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (reply.gate) await reply.gate;
    return fetchJsonResponse(reply.body, reply.status);
  });
}

const callsTo = (fetchMock: FetchMock, pathname: string) =>
  fetchMock.mock.calls.filter(
    ([input]) =>
      new URL(String(input), "http://localhost").pathname === pathname,
  );
/** The query of each eligibility preflight sent. */
const preflightParams = (fetchMock: FetchMock) =>
  callsTo(fetchMock, "/api/committee/eligibility").map(([input]) =>
    Object.fromEntries(new URL(String(input), "http://localhost").searchParams),
  );
const bodyOf = (call: Parameters<FetchMockImpl> | undefined) =>
  JSON.parse(String(call?.[1]?.body)) as Record<string, unknown>;

function renderDrawer({
  role = PrivilegeLevel.Admin,
  action = { kind: "add-member", committee: REF, seatNumber: 2 },
  committeeDetail = detail(),
}: {
  role?: PrivilegeLevel;
  action?: CommitteeAction;
  committeeDetail?: CommitteeDetailResponse;
} = {}) {
  const onClose = jest.fn();
  const onComplete = jest.fn();
  render(
    <GlobalContext.Provider
      value={{ actingPrivilege: role, setActingPrivilege: () => undefined }}
    >
      <CommitteeActionDrawer
        action={action}
        detail={committeeDetail}
        onClose={onClose}
        onComplete={onComplete}
      />
    </GlobalContext.Provider>,
  );
  return { onClose, onComplete };
}

const drawer = () => screen.getByRole("dialog");

async function searchAndSelect(name = "Jane Doe") {
  await userEvent.type(within(drawer()).getByLabelText("Last name"), "Doe");
  await userEvent.click(
    within(drawer()).getByRole("button", { name: "Search" }),
  );
  await userEvent.click(
    await within(drawer()).findByRole("button", { name: `Select ${name}` }),
  );
}

const continueButton = () =>
  within(drawer()).getByRole("button", { name: "Continue" });

beforeEach(() => {
  jest.clearAllMocks();
  resetExitInstructionsCache();
  jest
    .mocked(hasPrivilegeFor)
    .mockImplementation(
      jest.requireActual<typeof UtilsModule>("~/lib/utils").hasPrivilegeFor,
    );
});

// --- Tests -------------------------------------------------------------------------

describe("CommitteeActionDrawer: find candidate", () => {
  it("names the action and committee, and searches the committee's AD by default", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [
        { body: { data: [SAM, JANE], totalRecords: 2 } },
      ],
    });
    renderDrawer();

    expect(
      within(drawer()).getByRole("heading", { level: 2, name: "Add member" }),
    ).toBeInTheDocument();
    expect(drawer()).toHaveTextContent("GREECE · LD 1 · ED 5");
    expect(
      within(drawer()).getByRole("heading", {
        level: 3,
        name: /Find candidate/,
      }),
    ).toBeInTheDocument();
    expect(
      within(drawer()).getByRole("checkbox", {
        name: "Only eligible candidates",
      }),
    ).toBeChecked();

    await userEvent.type(within(drawer()).getByLabelText("Last name"), "Doe");
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Search" }),
    );

    const results = await within(drawer()).findByRole("list", {
      name: "Candidates",
    });
    expect(
      bodyOf(callsTo(fetchMock, "/api/fetchFilteredData")[0]).searchQuery,
    ).toEqual([
      { field: "stateAssmblyDistrict", values: ["134"] },
      { field: "lastName", values: ["DOE"] }, // normalized
    ]);
    expect(drawer()).toHaveTextContent(
      "Voters living in this committee's assembly district.",
    );
    // An existing member is listed but cannot be picked.
    const sam = within(results).getByRole("listitem", { name: /Sam Seated/ });
    expect(sam).toHaveTextContent("Already on this committee");
    expect(within(sam).queryByRole("button")).not.toBeInTheDocument();
    expect(
      within(results).getByRole("button", { name: "Select Jane Doe" }),
    ).toBeEnabled();
  });

  it("shows a candidate's whole name and street address", async () => {
    serve({
      "/api/fetchFilteredData": [
        {
          body: {
            data: [
              {
                ...JANE,
                middleInitial: "Q",
                suffixName: "JR",
                halfAddress: "-1",
                apartment: "4",
              },
            ],
            totalRecords: 1,
          },
        },
      ],
      "/api/committee/eligibility": [{ body: preflight() }],
    });
    renderDrawer();

    await searchAndSelect("Jane Q Doe JR");
    expect(drawer()).toHaveTextContent("12 1/2 Main St APT 4, GREECE");
  });

  it("searches everyone when only-eligible is unchecked, and says when nothing matched", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [], totalRecords: 0 } }],
    });
    renderDrawer();

    await userEvent.click(
      within(drawer()).getByRole("checkbox", {
        name: "Only eligible candidates",
      }),
    );
    await userEvent.type(within(drawer()).getByLabelText("First name"), "Zed");
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Search" }),
    );

    expect(
      await within(drawer()).findByText("No voters matched."),
    ).toBeInTheDocument();
    expect(
      bodyOf(callsTo(fetchMock, "/api/fetchFilteredData")[0]).searchQuery,
    ).toEqual([{ field: "firstName", values: ["ZED"] }]);
  });

  it("disables only-eligible when the committee has no AD, and searches by name instead of the ED", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
    });
    renderDrawer({
      action: {
        kind: "add-member",
        committee: { ...REF, assemblyDistrict: null },
        seatNumber: 2,
      },
    });

    const eligibleOnly = within(drawer()).getByRole("checkbox", {
      name: "Only eligible candidates",
    });
    expect(eligibleOnly).toBeDisabled();
    expect(eligibleOnly).not.toBeChecked();
    expect(eligibleOnly).toHaveAccessibleDescription(
      "Only eligible candidates is unavailable: this committee's ED has no crosswalk entry, so its assembly district is unknown.",
    );
    expect(
      within(drawer()).getByRole("button", { name: "Search" }),
    ).toBeDisabled();
    expect(drawer()).toHaveTextContent("Enter a voter ID or name.");

    await userEvent.type(within(drawer()).getByLabelText("Last name"), "Doe");
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Search" }),
    );

    await within(drawer()).findByRole("listitem", { name: /Jane Doe/ });
    expect(
      bodyOf(callsTo(fetchMock, "/api/fetchFilteredData")[0]).searchQuery,
    ).toEqual([{ field: "lastName", values: ["DOE"] }]);
  });

  it("keeps only-eligible on but adds no residency condition when the AD check is off", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
    });
    renderDrawer({
      action: {
        kind: "add-member",
        committee: { ...REF, assemblyDistrict: null },
        seatNumber: 2,
      },
      committeeDetail: detail({ requireAssemblyDistrictMatch: false }),
    });

    const eligibleOnly = within(drawer()).getByRole("checkbox", {
      name: "Only eligible candidates",
    });
    expect(eligibleOnly).toBeEnabled();
    expect(eligibleOnly).toBeChecked();

    await userEvent.type(within(drawer()).getByLabelText("Last name"), "Doe");
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Search" }),
    );

    await within(drawer()).findByRole("listitem", { name: /Jane Doe/ });
    expect(
      bodyOf(callsTo(fetchMock, "/api/fetchFilteredData")[0]).searchQuery,
    ).toEqual([{ field: "lastName", values: ["DOE"] }]);
  });

  it("blocks adding to a full committee before any candidate is picked", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
    });
    renderDrawer({ committeeDetail: detail({ filled: 4 }) });

    expect(within(drawer()).getByRole("alert")).toHaveTextContent(
      "This committee is full",
    );
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Search" }),
    );
    const jane = await within(drawer()).findByRole("listitem", {
      name: /Jane Doe/,
    });
    expect(
      within(jane).getByRole("button", { name: "Select Jane Doe" }),
    ).toBeDisabled();
  });
});

describe("CommitteeActionDrawer: review candidate", () => {
  it("checks eligibility for the selected candidate and continues when eligible", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
    });
    renderDrawer();
    await searchAndSelect();

    expect(
      within(drawer()).getByRole("heading", {
        level: 3,
        name: /Review candidate/,
      }),
    ).toBeInTheDocument();
    expect(
      await within(drawer()).findByText("Eligibility Snapshot"),
    ).toBeInTheDocument();
    const [url] = callsTo(fetchMock, "/api/committee/eligibility")[0] ?? [];
    expect(String(url)).toBe(
      "/api/committee/eligibility?voterRecordId=V-JANE&committeeListId=7",
    );
    expect(drawer()).toHaveTextContent("Committee seats: 1/4");
    expect(continueButton()).toBeEnabled();
  });

  it("shows nonblocking warnings and still allows continuing", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [
        {
          body: preflight({
            warnings: [
              { code: "POSSIBLY_INACTIVE", message: "Voter may be inactive." },
            ],
          }),
        },
      ],
    });
    renderDrawer();
    await searchAndSelect();

    expect(
      await within(drawer()).findByText("Non-blocking warnings"),
    ).toBeInTheDocument();
    expect(drawer()).toHaveTextContent("Voter may be inactive.");
    expect(continueButton()).toBeEnabled();
  });

  it("stops on a hard stop (submission roles get no override)", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [
        { body: preflight({ eligible: false, hardStops: ["PARTY_MISMATCH"] }) },
      ],
    });
    renderDrawer({ role: PrivilegeLevel.Leader });
    await searchAndSelect();

    expect(
      await within(drawer()).findByText("Ineligible for this committee"),
    ).toBeInTheDocument();
    expect(drawer()).toHaveTextContent("Party does not match");
    expect(continueButton()).toBeDisabled();
    expect(
      within(drawer()).queryByRole("checkbox", { name: /Override/ }),
    ).not.toBeInTheDocument();
  });

  it("lets an Admin override a hard stop with a required reason", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [
        { body: preflight({ eligible: false, hardStops: ["PARTY_MISMATCH"] }) },
      ],
      "/api/committee/add": [
        { body: { success: true, message: "Member added to committee" } },
      ],
    });
    const { onComplete } = renderDrawer();
    await searchAndSelect();
    await within(drawer()).findByText("Ineligible for this committee");
    expect(continueButton()).toBeDisabled();

    await userEvent.click(
      within(drawer()).getByRole("checkbox", {
        name: /Override these hard stops/,
      }),
    );
    await userEvent.click(continueButton());
    expect(continueButton()).toBeDisabled(); // reason still blank
    await userEvent.type(
      within(drawer()).getByLabelText(/Override reason/),
      "Approved by the chair",
    );
    await userEvent.click(continueButton());
    expect(drawer()).toHaveTextContent("Approved by the chair");
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Add member" }),
    );

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(bodyOf(callsTo(fetchMock, "/api/committee/add")[0])).toMatchObject({
      memberId: "V-JANE",
      forceAdd: true,
      overrideReason: "Approved by the chair",
    });
  });

  it("offers Retry when the eligibility check fails", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [
        { body: { error: "Failed to check eligibility" }, status: 500 },
        { body: preflight() },
      ],
    });
    renderDrawer();
    await searchAndSelect();

    expect(
      await within(drawer()).findByText("Eligibility Snapshot Unavailable"),
    ).toBeInTheDocument();
    expect(continueButton()).toBeDisabled();
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Retry eligibility check" }),
    );
    expect(
      await within(drawer()).findByText("Eligibility Snapshot"),
    ).toBeInTheDocument();
    expect(callsTo(fetchMock, "/api/committee/eligibility")).toHaveLength(2);
    expect(continueButton()).toBeEnabled();
  });

  it("goes back to the results to pick someone else", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
    });
    renderDrawer();
    await searchAndSelect();
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Back" }),
    );
    expect(
      within(drawer()).getByRole("button", { name: "Select Jane Doe" }),
    ).toBeInTheDocument();
  });
});

describe("CommitteeActionDrawer: Admin add", () => {
  it("adds an eligible voter from a different ED in the committee's AD without an override", async () => {
    const crossEdPreflight = preflight({
      snapshot: {
        voter: {
          voterRecordId: "V-JANE",
          name: "Jane Doe",
          homeCityTown: "GREECE",
          homeElectionDistrict: 9,
          homeAssemblyDistrict: "134",
          party: "DEM",
        },
        lted: {
          cityTown: "GREECE",
          legDistrict: 1,
          electionDistrict: 5,
          assemblyDistrict: "134",
        },
        committee: { activeMemberCount: 1, maxSeatsPerLted: 4 },
        warningState: "NONE",
      },
    });
    const fetchMock = serve({
      "/api/fetchFilteredData": [
        { body: { data: [JANE_DIFFERENT_ED], totalRecords: 1 } },
      ],
      "/api/committee/eligibility": [{ body: crossEdPreflight }],
      "/api/committee/add": [
        { body: { success: true, message: "Member added to committee" } },
      ],
    });
    const { onComplete } = renderDrawer();

    expect(
      within(drawer()).getByRole("checkbox", {
        name: "Only eligible candidates",
      }),
    ).toBeChecked();
    await searchAndSelect();

    expect(
      bodyOf(callsTo(fetchMock, "/api/fetchFilteredData")[0]).searchQuery,
    ).toEqual([
      { field: "stateAssmblyDistrict", values: ["134"] },
      { field: "lastName", values: ["DOE"] },
    ]);
    expect(
      await within(drawer()).findByText("Eligibility Snapshot"),
    ).toBeInTheDocument();
    expect(drawer()).toHaveTextContent(
      "Home ED: 9 (informational: it doesn't need to match the committee's ED)",
    );
    expect(drawer()).toHaveTextContent("Voter's Assembly District: 134");
    expect(drawer()).toHaveTextContent("Committee's Assembly District: 134");
    expect(continueButton()).toBeEnabled();
    expect(
      within(drawer()).queryByRole("checkbox", {
        name: /Override these hard stops/,
      }),
    ).not.toBeInTheDocument();

    await userEvent.click(continueButton());
    await userEvent.click(continueButton());
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Add member" }),
    );

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    const addBody = bodyOf(callsTo(fetchMock, "/api/committee/add")[0]);
    expect(addBody).toEqual({
      cityTown: "GREECE",
      legDistrict: 1,
      electionDistrict: 5,
      memberId: "V-JANE",
      membershipType: "APPOINTED",
    });
    expect(addBody).not.toHaveProperty("forceAdd");
    expect(addBody).not.toHaveProperty("overrideReason");
  });

  it("collects membership details, confirms the destination and adds the member", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/add": [
        { body: { success: true, message: "Member added to committee" } },
      ],
    });
    const { onComplete, onClose } = renderDrawer();
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());

    expect(
      within(drawer()).getByRole("heading", {
        level: 3,
        name: /Membership details/,
      }),
    ).toBeInTheDocument();
    expect(
      within(drawer()).getByRole("radio", { name: "Appointed" }),
    ).toBeChecked();
    await userEvent.click(
      within(drawer()).getByRole("radio", { name: "Petitioned" }),
    );
    await userEvent.type(
      within(drawer()).getByRole("textbox", { name: "Member contact email" }),
      "jane@example.com",
    );
    await userEvent.click(continueButton());

    expect(
      within(drawer()).getByRole("heading", { level: 3, name: /Confirm/ }),
    ).toBeInTheDocument();
    const summary = within(drawer()).getByRole("list", { name: "Summary" });
    expect(summary).toHaveTextContent("GREECE · LD 1 · ED 5");
    expect(summary).toHaveTextContent("Next open seat");
    expect(summary).toHaveTextContent("Jane Doe (V-JANE)");
    expect(summary).toHaveTextContent("Petitioned");
    expect(summary).toHaveTextContent("jane@example.com");

    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Add member" }),
    );

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith({
      title: "Member added",
      description: "Committee member added successfully",
      variant: "success",
    });
    expect(bodyOf(callsTo(fetchMock, "/api/committee/add")[0])).toEqual({
      cityTown: "GREECE",
      legDistrict: 1,
      electionDistrict: 5,
      memberId: "V-JANE",
      membershipType: "PETITIONED",
      email: "jane@example.com",
    });
    expect(captured("committee_member_added")).toEqual([
      {
        outcome: "success",
        override_used: false,
        ms_in_flow: expect.any(Number) as unknown,
      },
    ]);
  });

  it("keeps the drawer open with the server's hard stops, then succeeds on retry after an error", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/add": [
        {
          body: { success: false, error: "INELIGIBLE", reasons: ["CAPACITY"] },
          status: 422,
        },
        {
          body: { success: false, error: "Internal server error" },
          status: 500,
        },
        { body: { success: true, message: "Member added to committee" } },
      ],
    });
    const { onComplete, onClose } = renderDrawer();
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());
    await userEvent.click(continueButton());
    const add = () =>
      within(drawer()).getByRole("button", { name: "Add member" });

    await userEvent.click(add());
    const blocked = await within(drawer()).findByRole("alert");
    expect(blocked).toHaveTextContent("Cannot add member");
    expect(blocked).toHaveTextContent("Committee is at capacity");
    expect(onComplete).not.toHaveBeenCalled();

    await userEvent.click(add());
    await waitFor(() =>
      expect(within(drawer()).getByRole("alert")).toHaveTextContent(
        "Internal server error",
      ),
    );
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(add());
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(outcomes("committee_member_added")).toEqual([
      "ineligible",
      "error",
      "success",
    ]);
  });
});

describe("CommitteeActionDrawer: Admin add, meeting (ticket 07)", () => {
  const MEETING_LIST = {
    meetings: [
      {
        id: "meet-1",
        meetingDate: "2026-05-01T00:00:00.000Z",
        meetingType: "EXECUTIVE_COMMITTEE",
        notes: null,
      },
    ],
  };
  const CREATED = {
    meeting: {
      id: "meet-new",
      meetingDate: "2026-06-03T00:00:00.000Z",
      meetingType: "EXECUTIVE_COMMITTEE",
      notes: null,
    },
  };
  const meetingPicker = () =>
    within(drawer()).getByRole("combobox", { name: "Meeting (optional)" });
  const queryMeetingPicker = () =>
    within(drawer()).queryByRole("combobox", { name: "Meeting (optional)" });
  const meetingCalls = (fetchMock: FetchMock, method: "GET" | "POST") =>
    callsTo(fetchMock, "/api/admin/meetings").filter(
      ([, init]) => (init?.method ?? "GET") === method,
    );

  async function toDetailsStep() {
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());
  }

  it("offers an optional meeting only for Appointed, loaded when it first shows", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/admin/meetings": [{ body: MEETING_LIST }],
      "/api/committee/add": [{ body: { success: true, message: "ok" } }],
    });
    const { onComplete } = renderDrawer();
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    expect(meetingCalls(fetchMock, "GET")).toHaveLength(0);
    await userEvent.click(continueButton());

    await waitFor(() => expect(meetingPicker()).toBeEnabled());
    expect(meetingCalls(fetchMock, "GET")).toHaveLength(1);
    expect(meetingPicker()).toHaveValue("");
    expect(
      within(meetingPicker())
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["No meeting", "May 1, 2026 · Executive committee", "New meeting…"]);
    expect(meetingPicker()).toHaveAccessibleDescription(/Leave it as No meeting for a data fix/);

    await userEvent.selectOptions(meetingPicker(), "meet-1");
    await userEvent.click(within(drawer()).getByRole("radio", { name: "Petitioned" }));
    expect(queryMeetingPicker()).not.toBeInTheDocument();

    await userEvent.click(continueButton());
    const summary = within(drawer()).getByRole("list", { name: "Summary" });
    expect(summary).toHaveTextContent("Petitioned");
    expect(summary).not.toHaveTextContent("Meeting");
    await userEvent.click(within(drawer()).getByRole("button", { name: "Add member" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    const body = bodyOf(callsTo(fetchMock, "/api/committee/add")[0]);
    expect(body.membershipType).toBe("PETITIONED");
    expect(body).not.toHaveProperty("meetingRecordId");
  });

  it("is not offered on a Leader's submission", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
    });
    renderDrawer({ role: PrivilegeLevel.Leader });
    await toDetailsStep();
    expect(queryMeetingPicker()).not.toBeInTheDocument();
    expect(meetingCalls(fetchMock, "GET")).toHaveLength(0);
  });

  it("creates a meeting inline, selects it, and adds the member at it", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      // The list, then the create.
      "/api/admin/meetings": [{ body: MEETING_LIST }, { body: CREATED, status: 201 }],
      "/api/committee/add": [{ body: { success: true, message: "ok" } }],
    });
    const { onComplete } = renderDrawer();
    await toDetailsStep();
    await waitFor(() => expect(meetingPicker()).toBeEnabled());

    await userEvent.selectOptions(meetingPicker(), "New meeting…");
    const step = within(drawer()).getByRole("group", { name: "New meeting" });
    expect(within(step).getByLabelText("Meeting date")).toHaveFocus();
    expect(within(step).getByRole("radio", { name: "Executive committee" })).toBeChecked();
    expect(meetingPicker()).toHaveDisplayValue("New meeting…");
    // Continuing now would drop the half-made meeting; the step says why.
    expect(continueButton()).toBeDisabled();
    expect(continueButton()).toHaveAccessibleDescription(
      "Create the meeting or cancel it to continue.",
    );

    await userEvent.type(within(step).getByLabelText("Meeting date"), "2026-06-03");
    await userEvent.click(within(step).getByRole("button", { name: "Create meeting" }));

    await waitFor(() => expect(meetingPicker()).toHaveValue("meet-new"));
    expect(meetingPicker()).toHaveFocus();
    expect(within(drawer()).queryByRole("group", { name: "New meeting" })).not.toBeInTheDocument();
    expect(drawer()).not.toHaveTextContent("Create the meeting or cancel it to continue.");
    expect(continueButton()).toBeEnabled();
    expect(bodyOf(meetingCalls(fetchMock, "POST")[0])).toEqual({
      meetingDate: "2026-06-03",
      meetingType: "EXECUTIVE_COMMITTEE",
    });
    expect(
      within(meetingPicker())
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "No meeting",
      "Jun 3, 2026 · Executive committee",
      "May 1, 2026 · Executive committee",
      "New meeting…",
    ]);

    await userEvent.click(continueButton());
    expect(within(drawer()).getByRole("list", { name: "Summary" })).toHaveTextContent(
      "MeetingJun 3, 2026 · Executive committee",
    );
    await userEvent.click(within(drawer()).getByRole("button", { name: "Add member" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(bodyOf(callsTo(fetchMock, "/api/committee/add")[0])).toEqual({
      cityTown: "GREECE",
      legDistrict: 1,
      electionDistrict: 5,
      memberId: "V-JANE",
      membershipType: "APPOINTED",
      meetingRecordId: "meet-new",
    });
  });

  it("leaves the create step when No meeting is picked instead", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/admin/meetings": [{ body: MEETING_LIST }],
    });
    renderDrawer();
    await toDetailsStep();
    await waitFor(() => expect(meetingPicker()).toBeEnabled());
    await userEvent.selectOptions(meetingPicker(), "New meeting…");
    expect(continueButton()).toBeDisabled();

    await userEvent.selectOptions(meetingPicker(), "No meeting");
    expect(within(drawer()).queryByRole("group", { name: "New meeting" })).not.toBeInTheDocument();
    expect(meetingPicker()).toHaveValue("");
    expect(continueButton()).toBeEnabled();
  });

  it("sends no meeting when Appointed is left at No meeting", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/admin/meetings": [{ body: MEETING_LIST }],
      "/api/committee/add": [{ body: { success: true, message: "ok" } }],
    });
    const { onComplete } = renderDrawer();
    await toDetailsStep();
    await waitFor(() => expect(meetingPicker()).toBeEnabled());
    await userEvent.click(continueButton());
    expect(within(drawer()).getByRole("list", { name: "Summary" })).not.toHaveTextContent(
      "Meeting",
    );
    await userEvent.click(within(drawer()).getByRole("button", { name: "Add member" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(bodyOf(callsTo(fetchMock, "/api/committee/add")[0])).not.toHaveProperty(
      "meetingRecordId",
    );
  });

  it("returns to step 3 beside the picker on a meetingRecordId field error", async () => {
    const message = "This meeting record no longer exists.";
    const errorBody = {
      success: false,
      error: "Invalid meetingRecordId",
      fieldErrors: { meetingRecordId: [message] },
    };
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/admin/meetings": [{ body: MEETING_LIST }],
      "/api/committee/add": [
        {
          body: errorBody,
          status: 422,
        },
      ],
    });
    renderDrawer();
    await toDetailsStep();
    await waitFor(() => expect(meetingPicker()).toBeEnabled());
    await userEvent.selectOptions(meetingPicker(), "meet-1");
    await userEvent.click(continueButton());
    await userEvent.click(within(drawer()).getByRole("button", { name: "Add member" }));

    await waitFor(() =>
      expect(meetingPicker()).toHaveAttribute("aria-invalid", "true"),
    );
    expect(meetingPicker()).toHaveAccessibleDescription(expect.stringContaining(message));
    await waitFor(() => expect(meetingPicker()).toHaveFocus());
    expect(meetingPicker()).toHaveValue("meet-1");
  });
});

describe("CommitteeActionDrawer: contact details", () => {
  const emailInput = () =>
    within(drawer()).getByRole("textbox", { name: "Member contact email" });
  const phoneInput = () =>
    within(drawer()).getByRole("textbox", { name: "Member contact phone" });
  const onDetailsStep = () =>
    within(drawer()).getByRole("heading", { level: 3, name: /Membership details/ });

  /** The control is marked invalid and described by the message beside it. */
  function expectFieldError(input: HTMLElement, message: string) {
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(message);
  }

  it("won't pass step 3 with an invalid email or phone, and says why beside each field", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/requestAdd": [{ body: { success: true, message: "ok" } }],
    });
    renderDrawer({ role: PrivilegeLevel.Leader });
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());

    await userEvent.type(emailInput(), "not-an-email");
    await userEvent.type(phoneInput(), "abc");
    await userEvent.click(continueButton());

    expect(onDetailsStep()).toBeInTheDocument();
    expectFieldError(emailInput(), MEMBER_EMAIL_MESSAGE);
    expectFieldError(phoneInput(), MEMBER_PHONE_MESSAGE);
    expect(emailInput()).toHaveFocus();

    // Fixing a field clears its message; the other still blocks.
    await userEvent.clear(emailInput());
    await userEvent.type(emailInput(), "jane@example.com");
    expect(emailInput()).not.toHaveAttribute("aria-invalid");
    expect(emailInput()).not.toHaveAccessibleDescription();
    await userEvent.click(continueButton());
    expect(onDetailsStep()).toBeInTheDocument();
    expect(phoneInput()).toHaveFocus();

    await userEvent.clear(phoneInput());
    await userEvent.type(phoneInput(), "(585) 555-0123");
    await userEvent.click(continueButton());
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Submit candidate" }),
    );

    await waitFor(() =>
      expect(callsTo(fetchMock, "/api/committee/requestAdd")).toHaveLength(1),
    );
    expect(bodyOf(callsTo(fetchMock, "/api/committee/requestAdd")[0])).toMatchObject({
      email: "jane@example.com",
      phone: "(585) 555-0123",
    });
  });

  it("lets a whitespace-only email and phone pass step 3 and leaves them out of the request", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/requestAdd": [{ body: { success: true, message: "ok" } }],
    });
    renderDrawer({ role: PrivilegeLevel.Leader });
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());

    await userEvent.type(emailInput(), "   ");
    await userEvent.type(phoneInput(), "  ");
    await userEvent.click(continueButton());

    expect(
      within(drawer()).getByRole("heading", { level: 3, name: /Confirm/ }),
    ).toBeInTheDocument();
    expect(within(drawer()).getByRole("list", { name: "Summary" })).not.toHaveTextContent(
      "Contact",
    );
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Submit candidate" }),
    );

    await waitFor(() =>
      expect(callsTo(fetchMock, "/api/committee/requestAdd")).toHaveLength(1),
    );
    const body = bodyOf(callsTo(fetchMock, "/api/committee/requestAdd")[0]);
    expect(body).not.toHaveProperty("email");
    expect(body).not.toHaveProperty("phone");
  });

  it("returns to step 3 with the server's field errors and focuses the first invalid field", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/add": [
        {
          body: {
            success: false,
            error: "Invalid request data",
            fieldErrors: { phone: ["Phone is not accepted"], memberId: ["Required"] },
          },
          status: 422,
        },
      ],
    });
    const { onClose } = renderDrawer();
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());
    await userEvent.type(phoneInput(), "585-555-0123");
    await userEvent.click(continueButton());
    await userEvent.click(within(drawer()).getByRole("button", { name: "Add member" }));

    await waitFor(() => expect(onDetailsStep()).toBeInTheDocument());
    expectFieldError(phoneInput(), "Phone is not accepted");
    expect(emailInput()).not.toHaveAttribute("aria-invalid");
    await waitFor(() => expect(phoneInput()).toHaveFocus());
    expect(drawer().contains(document.activeElement)).toBe(true);
    expect(phoneInput()).toHaveValue("585-555-0123");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("puts a server requestNotes error beside the reviewer notes on a submission", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/requestAdd": [
        {
          body: {
            success: false,
            error: "Invalid request data",
            fieldErrors: { requestNotes: ["Notes are too long"] },
          },
          status: 422,
        },
      ],
    });
    renderDrawer({ role: PrivilegeLevel.Leader });
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());
    const notesInput = () =>
      within(drawer()).getByRole("textbox", { name: "Notes for the reviewer" });
    await userEvent.type(notesInput(), "Please review");
    await userEvent.click(continueButton());
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Submit candidate" }),
    );

    await waitFor(() => expect(onDetailsStep()).toBeInTheDocument());
    expectFieldError(notesInput(), "Notes are too long");
    await waitFor(() => expect(notesInput()).toHaveFocus());
    expect(notesInput()).toHaveValue("Please review");
  });

  it("keeps focus in the drawer, on the error alert, after a non-field error", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/add": [
        {
          body: { success: false, error: "INELIGIBLE", reasons: ["CAPACITY"] },
          status: 422,
        },
        { body: { success: false, error: "Internal server error" }, status: 500 },
      ],
    });
    renderDrawer();
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());
    await userEvent.click(continueButton());
    const add = () => within(drawer()).getByRole("button", { name: "Add member" });

    await userEvent.click(add());
    const blocked = await within(drawer()).findByRole("alert");
    await waitFor(() => expect(blocked).toHaveFocus());
    expect(drawer().contains(document.activeElement)).toBe(true);

    await userEvent.click(add());
    await waitFor(() =>
      expect(within(drawer()).getByRole("alert")).toHaveTextContent("Internal server error"),
    );
    await waitFor(() => expect(within(drawer()).getByRole("alert")).toHaveFocus());
  });
});

describe("CommitteeActionDrawer: submission roles", () => {
  it("submits a candidate through requestAdd for a Leader", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/requestAdd": [{ body: { success: true, message: "ok" } }],
    });
    const { onComplete } = renderDrawer({ role: PrivilegeLevel.Leader });
    expect(
      within(drawer()).getByRole("heading", {
        level: 2,
        name: "Submit candidate",
      }),
    ).toBeInTheDocument();

    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    expect(preflightParams(fetchMock)[0]).not.toHaveProperty("removeMemberId");
    expect(drawer()).not.toHaveTextContent("A replacement doesn't change this count");
    await userEvent.click(continueButton());
    expect(
      within(drawer()).queryByRole("radio", { name: "Appointed" }),
    ).not.toBeInTheDocument();
    await userEvent.type(
      within(drawer()).getByLabelText("Notes for the reviewer"),
      "Active volunteer",
    );
    await userEvent.click(continueButton());

    expect(drawer()).toHaveTextContent(
      "not on the committee until an Admin accepts",
    );
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Submit candidate" }),
    );

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(callsTo(fetchMock, "/api/committee/add")).toHaveLength(0);
    expect(bodyOf(callsTo(fetchMock, "/api/committee/requestAdd")[0])).toEqual({
      cityTown: "GREECE",
      legDistrict: 1,
      electionDistrict: 5,
      addMemberId: "V-JANE",
      requestNotes: "Active volunteer",
    });
    expect(toast).toHaveBeenCalledWith({
      title: "Candidate submitted",
      description: "Submitted your request for approval",
      variant: "success",
    });
    // A Submission is not a member yet.
    expect(captured("committee_member_added")).toEqual([]);
    expect(captured("submission_created")).toEqual([
      {
        replacement: false,
        outcome: "success",
        ms_in_flow: expect.any(Number) as unknown,
      },
    ]);
  });

  it("submits a replacement with the occupant as the target, even on a full committee", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/exit-instructions": [
        { body: { text: "Send the letter to stephen@example.org." } },
      ],
      "/api/committee/requestAdd": [{ body: { success: true, message: "ok" } }],
    });
    const { onComplete } = renderDrawer({
      role: PrivilegeLevel.Leader,
      action: { kind: "replace-member", committee: REF, memberId: "V-SEATED" },
      committeeDetail: detail({ filled: 4 }),
    });
    expect(
      within(drawer()).getByRole("heading", {
        level: 2,
        name: "Replace member",
      }),
    ).toBeInTheDocument();
    expect(drawer()).toHaveTextContent(
      "Replacing Sam Seated (V-SEATED), seat 1",
    );
    expect(
      within(drawer()).queryByText(/This committee is full/),
    ).not.toBeInTheDocument();

    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    // The preflight is told who is leaving, so a full committee passes.
    expect(preflightParams(fetchMock)).toEqual([
      { voterRecordId: "V-JANE", committeeListId: "7", removeMemberId: "V-SEATED" },
    ]);
    expect(drawer()).toHaveTextContent("A replacement doesn't change this count");
    await userEvent.click(continueButton());
    await userEvent.click(continueButton());

    // Step 4 of 5: why the outgoing member is leaving (ticket 09).
    expect(
      within(drawer()).getByRole("heading", { name: /Why they're leaving/ }),
    ).toBeInTheDocument();
    expect(continueButton()).toBeDisabled();
    await userEvent.click(within(drawer()).getByLabelText("Should be removed"));
    await chooseSelectOption(
      within(drawer()).getByLabelText(/^Reason/),
      "Deceased",
    );
    await userEvent.click(continueButton());

    const summary = within(drawer()).getByRole("list", { name: "Summary" });
    expect(summary).toHaveTextContent("Sam Seated (V-SEATED), seat 1");
    expect(summary).toHaveTextContent("Should be removed");
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Submit candidate" }),
    );

    // The same instructions as a standalone report, before anything is sent.
    const dialog = await screen.findByRole("alertdialog");
    await within(dialog).findByRole("link", { name: "stephen@example.org" });
    expect(callsTo(fetchMock, "/api/committee/requestAdd")).toHaveLength(0);
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: "I understand, submit replacement",
      }),
    );

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(
      bodyOf(callsTo(fetchMock, "/api/committee/requestAdd")[0]),
    ).toMatchObject({
      addMemberId: "V-JANE",
      removeMemberId: "V-SEATED",
      exitReport: { kind: "REMOVAL", removalReason: "DECEASED" },
    });
    expect(captured("submission_created")).toEqual([
      expect.objectContaining({ replacement: true, outcome: "success" }),
    ]);
  });

  it("pairs a replacement with the member's pending report instead of filing another", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/exit-instructions": [{ body: { text: null } }],
      "/api/committee/requestAdd": [{ body: { success: true, message: "ok" } }],
    });
    const { onComplete } = renderDrawer({
      role: PrivilegeLevel.Leader,
      action: { kind: "replace-member", committee: REF, memberId: "V-SEATED" },
      committeeDetail: {
        ...detail(),
        pendingExitReports: [
          {
            membershipId: "m-seated",
            voterRecordId: "V-SEATED",
            firstName: "Sam",
            middleInitial: null,
            lastName: "Seated",
            suffixName: null,
            seatNumber: 1,
            kind: "RESIGNATION",
            reportedAt: "2026-10-30T15:04:05.678Z",
            isOwnReport: true,
            complete: true,
            replacement: null,
            letter: null,
          },
        ],
      },
    });

    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());
    await userEvent.click(continueButton());

    expect(drawer()).toHaveTextContent(/You already reported the resignation of Sam Seated/);
    // Kept as reported by default: nothing to fill in.
    expect(within(drawer()).queryByLabelText("Should be removed")).not.toBeInTheDocument();
    await userEvent.click(continueButton());
    expect(
      within(drawer()).getByRole("list", { name: "Summary" }),
    ).toHaveTextContent("Resigned (as already reported)");
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Submit candidate" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(
      await within(dialog).findByRole("button", {
        name: "I understand, submit replacement",
      }),
    );

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    const body = bodyOf(callsTo(fetchMock, "/api/committee/requestAdd")[0]);
    expect(body).toMatchObject({
      removeMemberId: "V-SEATED",
      existingExitReportedAt: "2026-10-30T15:04:05.678Z",
    });
    expect(body).not.toHaveProperty("exitReport");
  });

  it("says a pending report's letter stays when the Leader updates it", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/exit-instructions": [{ body: { text: null } }],
    });
    renderDrawer({
      role: PrivilegeLevel.Leader,
      action: { kind: "replace-member", committee: REF, memberId: "V-SEATED" },
      committeeDetail: {
        ...detail(),
        pendingExitReports: [
          {
            membershipId: "m-seated",
            voterRecordId: "V-SEATED",
            firstName: "Sam",
            middleInitial: null,
            lastName: "Seated",
            suffixName: null,
            seatNumber: 1,
            kind: "RESIGNATION",
            reportedAt: "2026-10-30T15:04:05.678Z",
            isOwnReport: true,
            complete: true,
            replacement: null,
            letter: { fileName: "letter.pdf", contentType: "application/pdf" },
          },
        ],
      },
    });

    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());
    await userEvent.click(continueButton());

    expect(
      within(drawer()).getByLabelText(/Update the report/),
    ).toHaveAccessibleName(
      expect.stringContaining(
        "The attached letter (letter.pdf) stays if it is still a resignation.",
      ) as string,
    );
  });

  it("makes the Leader rewrite a pending report that is missing details", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/exit-instructions": [{ body: { text: null } }],
      "/api/committee/requestAdd": [{ body: { success: true, message: "ok" } }],
    });
    const { onComplete } = renderDrawer({
      role: PrivilegeLevel.Leader,
      action: { kind: "replace-member", committee: REF, memberId: "V-SEATED" },
      committeeDetail: {
        ...detail(),
        pendingExitReports: [
          {
            membershipId: "m-seated",
            voterRecordId: "V-SEATED",
            firstName: "Sam",
            middleInitial: null,
            lastName: "Seated",
            suffixName: null,
            seatNumber: 1,
            kind: "RESIGNATION",
            reportedAt: "2026-10-30T15:04:05.678Z",
            isOwnReport: true,
            complete: false,
            replacement: null,
            letter: null,
          },
        ],
      },
    });

    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());
    await userEvent.click(continueButton());

    expect(drawer()).toHaveTextContent(/That report is missing details/);
    expect(within(drawer()).queryByLabelText(/Update the report/)).not.toBeInTheDocument();
    expect(continueButton()).toBeDisabled();
    await userEvent.click(within(drawer()).getByLabelText("Should be removed"));
    await chooseSelectOption(
      within(drawer()).getByLabelText(/^Reason/),
      "Deceased",
    );
    await userEvent.click(continueButton());
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Submit candidate" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(
      await within(dialog).findByRole("button", {
        name: "I understand, submit replacement",
      }),
    );

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(bodyOf(callsTo(fetchMock, "/api/committee/requestAdd")[0])).toMatchObject({
      removeMemberId: "V-SEATED",
      existingExitReportedAt: "2026-10-30T15:04:05.678Z",
      exitReport: { kind: "REMOVAL", removalReason: "DECEASED" },
    });
  });

  it("blocks a second replacement for a member already being replaced", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/exit-instructions": [{ body: { text: null } }],
    });
    renderDrawer({
      role: PrivilegeLevel.Leader,
      action: { kind: "replace-member", committee: REF, memberId: "V-SEATED" },
      committeeDetail: {
        ...detail(),
        pendingExitReports: [
          {
            membershipId: "m-seated",
            voterRecordId: "V-SEATED",
            firstName: "Sam",
            middleInitial: null,
            lastName: "Seated",
            suffixName: null,
            seatNumber: 1,
            kind: "REMOVAL",
            reportedAt: "2026-10-30T15:04:05.678Z",
            isOwnReport: false,
            complete: true,
            letter: null,
            replacement: {
              membershipId: "m-other",
              voterRecordId: "V-OTHER",
              firstName: "Oscar",
              middleInitial: null,
              lastName: "Other",
              suffixName: null,
            },
          },
        ],
      },
    });

    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());
    await userEvent.click(continueButton());

    expect(within(drawer()).getByRole("alert")).toHaveTextContent(
      "Sam Seated is already being replaced by Oscar Other",
    );
    expect(continueButton()).toBeDisabled();
  });

  it("offers no action to ReadAccess", () => {
    serve({});
    renderDrawer({ role: PrivilegeLevel.ReadAccess });
    expect(drawer()).toHaveTextContent(
      "Your role can't change this committee.",
    );
    expect(
      within(drawer()).queryByRole("button", { name: "Search" }),
    ).not.toBeInTheDocument();
  });
});

// --- Ticket 14: removal and resignation ------------------------------------------------

const REMOVE: CommitteeAction = {
  kind: "remove-member",
  committee: REF,
  memberId: "V-SEATED",
};
const RESIGN: CommitteeAction = {
  kind: "record-resignation",
  committee: REF,
  memberId: "V-SEATED",
};
const hint = () => within(drawer()).getByTestId("member-exit-requirements");

describe("CommitteeActionDrawer: already pending (ticket 26)", () => {
  const PENDING_JANE = {
    voterRecordId: "V-JANE",
    firstName: "Jane",
    middleInitial: null,
    lastName: "Doe",
    suffixName: null,
    membershipId: "m-pending",
    submittedAt: "2026-11-18T15:00:00.000Z",
    isOwnSubmission: true,
    replacementFor: null,
    replacementExitReport: null,
  };
  const withPendingJane = () => ({ ...detail(), pending: [PENDING_JANE] });

  async function searchForJane() {
    await userEvent.type(within(drawer()).getByLabelText("Last name"), "Doe");
    await userEvent.click(within(drawer()).getByRole("button", { name: "Search" }));
    const results = await within(drawer()).findByRole("list", { name: "Candidates" });
    return within(results).getByRole("listitem", { name: /Jane Doe/ });
  }

  it("marks a pending voter in search and doesn't let a Leader submit them again", async () => {
    serve({ "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }] });
    renderDrawer({ role: PrivilegeLevel.Leader, committeeDetail: withPendingJane() });

    const jane = await searchForJane();
    expect(jane).toHaveTextContent("Already pending");
    expect(within(jane).queryByRole("button")).not.toBeInTheDocument();
  });

  it("lets an Admin pick a pending voter to add directly, marked at step 2", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
    });
    renderDrawer({ committeeDetail: withPendingJane() });

    const jane = await searchForJane();
    expect(jane).toHaveTextContent("Already pending");
    await userEvent.click(within(jane).getByRole("button", { name: "Select Jane Doe" }));
    await within(drawer()).findByText("Eligibility Snapshot");

    expect(drawer()).toHaveTextContent(
      "Jane Doe was submitted for this committee on Nov 18, 2026.",
    );
    expect(drawer()).toHaveTextContent("Adding them here makes them a member");
    expect(continueButton()).toBeEnabled();
  });

  it("marks step 2 and blocks Continue when a submission arrives for the selected voter", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
    });
    const action: CommitteeAction = { kind: "add-member", committee: REF, seatNumber: 2 };
    const ui = (committeeDetail: CommitteeDetailResponse) => (
      <GlobalContext.Provider
        value={{ actingPrivilege: PrivilegeLevel.Leader, setActingPrivilege: () => undefined }}
      >
        <CommitteeActionDrawer
          action={action}
          detail={committeeDetail}
          onClose={jest.fn()}
          onComplete={jest.fn()}
        />
      </GlobalContext.Provider>
    );
    const { rerender } = render(ui(detail()));
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    expect(continueButton()).toBeEnabled();

    // A background refresh shows someone else already submitted Jane.
    rerender(ui(withPendingJane()));

    expect(within(drawer()).getByText("Already pending")).toBeInTheDocument();
    expect(drawer()).toHaveTextContent("can't be submitted again");
    expect(continueButton()).toBeDisabled();
  });

  it("shows a duplicate submission's 409 as an error naming the pending request, with no success toast", async () => {
    const message =
      "Already pending for this committee: submitted Nov 18, 2026, waiting for an Admin to review it.";
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      // The roster hadn't caught up with the earlier submission yet.
      "/api/committee/requestAdd": [
        { status: 409, body: { success: false, error: message } },
      ],
    });
    const { onComplete, onClose } = renderDrawer({ role: PrivilegeLevel.Leader });
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());
    await userEvent.click(continueButton());
    await userEvent.click(within(drawer()).getByRole("button", { name: "Submit candidate" }));

    const alert = await within(drawer()).findByRole("alert");
    expect(alert).toHaveTextContent(message);
    await waitFor(() => expect(alert).toHaveFocus());
    expect(toast).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("CommitteeActionDrawer: completion (ticket 27)", () => {
  it("waits for the caller's refresh before the toast and the close, then focuses what it returns", async () => {
    serve({
      "/api/fetchFilteredData": [{ body: { data: [JANE], totalRecords: 1 } }],
      "/api/committee/eligibility": [{ body: preflight() }],
      "/api/committee/add": [{ body: { success: true, message: "Member added" } }],
    });
    let finishRefresh: (target: HTMLElement | null) => void = () => undefined;
    const onComplete = jest.fn(
      () => new Promise<HTMLElement | null>((r) => (finishRefresh = r)),
    );
    function Harness() {
      const [action, setAction] = React.useState<CommitteeAction | null>({
        kind: "add-member",
        committee: REF,
        seatNumber: 2,
      });
      return (
        <GlobalContext.Provider
          value={{ actingPrivilege: PrivilegeLevel.Admin, setActingPrivilege: () => undefined }}
        >
          <button type="button">New seat actions</button>
          <CommitteeActionDrawer
            action={action}
            detail={detail()}
            onClose={() => setAction(null)}
            onComplete={onComplete}
          />
        </GlobalContext.Provider>
      );
    }
    render(<Harness />);
    await searchAndSelect();
    await within(drawer()).findByText("Eligibility Snapshot");
    await userEvent.click(continueButton());
    await userEvent.click(continueButton());
    await userEvent.click(within(drawer()).getByRole("button", { name: "Add member" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith("V-JANE"));
    expect(within(drawer()).getByRole("button", { name: "Adding…" })).toBeDisabled();
    expect(toast).not.toHaveBeenCalled();

    const newSeat = screen.getByRole("button", { name: "New seat actions", hidden: true });
    act(() => finishRefresh(newSeat));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(toast).toHaveBeenCalledWith({
      title: "Member added",
      description: "Committee member added successfully",
      variant: "success",
    });
    await waitFor(() => expect(newSeat).toHaveFocus());
  });
});

describe("CommitteeActionDrawer: remove member", () => {
  it("requires a reason, and notes for Other, then removes and completes", async () => {
    const fetchMock = serve({
      "/api/committee/remove": [{ body: { status: "success" } }],
    });
    const { onComplete, onClose } = renderDrawer({ action: REMOVE });

    expect(
      within(drawer()).getByRole("heading", {
        level: 2,
        name: "Remove member",
      }),
    ).toBeInTheDocument();
    expect(drawer()).toHaveTextContent(
      "Removing Sam Seated (V-SEATED), seat 1",
    );
    expect(drawer()).toHaveTextContent(
      "administrative removal, not a resignation",
    );
    const remove = within(drawer()).getByRole("button", {
      name: "Remove member",
    });
    expect(remove).toBeDisabled();
    expect(hint()).toHaveTextContent("Choose a reason.");

    await chooseSelectOption(
      within(drawer()).getByLabelText(/Reason for removal/),
      "Other",
    );
    expect(remove).toBeDisabled();
    expect(hint()).toHaveTextContent(
      "Notes are required when the reason is Other.",
    );
    expect(
      within(drawer()).getByLabelText("Notes (required)"),
    ).toBeInTheDocument();

    await userEvent.type(
      within(drawer()).getByLabelText("Notes (required)"),
      "Asked to step down",
    );
    expect(remove).toBeEnabled();
    await userEvent.click(remove);

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith({
      title: "Member removed",
      description: "Committee member removed successfully",
      variant: "success",
    });
    expect(bodyOf(callsTo(fetchMock, "/api/committee/remove")[0])).toEqual({
      cityTown: "GREECE",
      legDistrict: 1,
      electionDistrict: 5,
      memberId: "V-SEATED",
      removalReason: "OTHER",
      removalNotes: "Asked to step down",
    });
    expect(captured("committee_member_removed")).toEqual([
      { flow: "remove", outcome: "success", reason: "OTHER" },
    ]);
  });

  it("keeps the drawer open with the server's error", async () => {
    serve({
      "/api/committee/remove": [
        {
          body: {
            status: "error",
            error:
              "Member does not have an active membership in this committee",
          },
          status: 400,
        },
      ],
    });
    const { onComplete, onClose } = renderDrawer({ action: REMOVE });
    await chooseSelectOption(
      within(drawer()).getByLabelText(/Reason for removal/),
      "Deceased",
    );
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Remove member" }),
    );

    expect(await within(drawer()).findByRole("alert")).toHaveTextContent(
      "Member does not have an active membership in this committee",
    );
    expect(onComplete).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(
      within(drawer()).getByRole("button", { name: "Remove member" }),
    ).toBeEnabled();
  });

  it("is Admin-only", () => {
    serve({});
    renderDrawer({ role: PrivilegeLevel.Leader, action: REMOVE });
    expect(drawer()).toHaveTextContent(
      "Your role can't change this committee.",
    );
    expect(
      within(drawer()).queryByRole("button", { name: "Remove member" }),
    ).not.toBeInTheDocument();
  });
});

describe("CommitteeActionDrawer: record resignation", () => {
  it("requires the received date and method, asks no reason, then records the resignation", async () => {
    const fetchMock = serve({
      "/api/committee/remove": [{ body: { status: "success" } }],
    });
    const { onComplete } = renderDrawer({ action: RESIGN });

    expect(
      within(drawer()).getByRole("heading", {
        level: 2,
        name: "Record resignation",
      }),
    ).toBeInTheDocument();
    expect(drawer()).toHaveTextContent(
      "Recording a resignation for Sam Seated (V-SEATED), seat 1",
    );
    const record = within(drawer()).getByRole("button", {
      name: "Record resignation",
    });
    expect(record).toBeDisabled();
    expect(hint()).toHaveTextContent(
      "Enter the date the resignation was received.",
    );
    expect(hint()).toHaveTextContent("Choose how it was received.");
    // A resignation has no reason (SRS §5, §6.5); notes can say why.
    expect(within(drawer()).queryByLabelText(/Reason/)).not.toBeInTheDocument();
    expect(
      within(drawer()).getByLabelText("Notes (optional)"),
    ).toBeInTheDocument();

    await userEvent.type(
      within(drawer()).getByLabelText(/Date resignation received/),
      "2026-10-01",
    );
    await userEvent.click(
      within(drawer()).getByRole("radio", { name: "Mail" }),
    );
    expect(record).toBeEnabled();
    await userEvent.click(record);

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(toast).toHaveBeenCalledWith({
      title: "Resignation recorded",
      description: "Resignation recorded successfully",
      variant: "success",
    });
    expect(bodyOf(callsTo(fetchMock, "/api/committee/remove")[0])).toEqual({
      cityTown: "GREECE",
      legDistrict: 1,
      electionDistrict: 5,
      memberId: "V-SEATED",
      action: "RESIGN",
      resignationDateReceived: "2026-10-01",
      resignationMethod: "MAIL",
    });
    expect(captured("committee_member_removed")).toEqual([
      { flow: "resign", outcome: "success", reason: "RESIGNATION" },
    ]);
  });
});

describe("CommitteeActionDrawer: exit-form focus after a failed submit", () => {
  const SERVER_ERROR: Reply = {
    status: 500,
    body: { success: false, error: "Internal server error" },
  };
  const VALIDATION_ERROR: Reply = {
    status: 422,
    body: {
      success: false,
      error: "Invalid request data",
      fieldErrors: { removalNotes: ["Notes are too long"] },
    },
  };

  /** The failure alert has focus, inside the drawer. */
  async function expectAlertFocused(text: string) {
    const alert = await within(drawer()).findByRole("alert");
    expect(alert).toHaveTextContent(text);
    await waitFor(() => expect(alert).toHaveFocus());
  }

  it("focuses the alert after a 500 and again after a following 422 (remove)", async () => {
    serve({ "/api/committee/remove": [SERVER_ERROR, VALIDATION_ERROR] });
    renderDrawer({ action: REMOVE });
    await chooseSelectOption(
      within(drawer()).getByLabelText(/Reason for removal/),
      "Deceased",
    );
    const remove = within(drawer()).getByRole("button", { name: "Remove member" });

    await userEvent.click(remove);
    await expectAlertFocused("Internal server error");

    await userEvent.click(remove);
    await expectAlertFocused("Invalid request data");
  });

  it("focuses the alert after a failed resignation", async () => {
    serve({ "/api/committee/remove": [SERVER_ERROR] });
    renderDrawer({ action: RESIGN });
    await userEvent.type(
      within(drawer()).getByLabelText(/Date resignation received/),
      "2026-10-01",
    );
    await userEvent.click(within(drawer()).getByRole("radio", { name: "Mail" }));
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Record resignation" }),
    );

    await expectAlertFocused("Internal server error");
  });

  it("focuses the alert after a 500 and again after a following 422 (report exit)", async () => {
    serve({
      "/api/committee/exit-instructions": [{ body: { text: null } }],
      "/api/committee/exitReport": [SERVER_ERROR, VALIDATION_ERROR],
    });
    const { onComplete } = renderDrawer({
      role: PrivilegeLevel.Leader,
      action: REPORT_EXIT,
    });
    const sendAfterInstructions = async () => {
      const dialog = await screen.findByRole("alertdialog");
      await userEvent.click(
        within(dialog).getByRole("button", { name: /send report/i }),
      );
    };

    await reportRemoval();
    await sendAfterInstructions();
    await expectAlertFocused("Internal server error");

    await userEvent.click(within(drawer()).getByRole("button", { name: "Report" }));
    await sendAfterInstructions();
    await expectAlertFocused("Invalid request data");
    expect(onComplete).not.toHaveBeenCalled();
  });
});

describe("CommitteeActionDrawer: closing", () => {
  it("closes on Escape and Cancel without completing", async () => {
    serve({});
    const { onClose, onComplete } = renderDrawer();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);

    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Cancel" }),
    );
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("refreshes but does not close a later opening when a closed drawer's mutation finishes", async () => {
    let release: () => void = () => undefined;
    serve({
      "/api/committee/remove": [
        {
          body: { status: "success" },
          gate: new Promise<void>((r) => (release = r)),
        },
      ],
    });
    const onClose = jest.fn();
    const onComplete = jest.fn();
    const ui = (action: CommitteeAction | null) => (
      <GlobalContext.Provider
        value={{
          actingPrivilege: PrivilegeLevel.Admin,
          setActingPrivilege: () => undefined,
        }}
      >
        <CommitteeActionDrawer
          action={action}
          detail={detail()}
          onClose={onClose}
          onComplete={onComplete}
        />
      </GlobalContext.Provider>
    );
    const { rerender } = render(ui(REMOVE));
    await chooseSelectOption(
      within(drawer()).getByLabelText(/Reason for removal/),
      "Deceased",
    );
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Remove member" }),
    );

    // Closed mid-flight, then another action opened.
    rerender(ui(null));
    rerender(ui({ kind: "add-member", committee: REF, seatNumber: 2 }));
    release();

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
    expect(
      within(drawer()).getByRole("heading", { level: 2, name: "Add member" }),
    ).toBeInTheDocument();
  });
});

describe("CommitteeActionDrawer: search guards", () => {
  it("won't search the whole voter file with nothing to narrow by", async () => {
    const fetchMock = serve({});
    renderDrawer();
    await userEvent.click(
      within(drawer()).getByRole("checkbox", {
        name: "Only eligible candidates",
      }),
    );
    const search = within(drawer()).getByRole("button", { name: "Search" });
    expect(search).toBeDisabled();
    expect(drawer()).toHaveTextContent(
      "Enter a voter ID or name, or turn on Only eligible candidates.",
    );
    await userEvent.type(within(drawer()).getByLabelText("Voter ID"), "123");
    expect(search).toBeEnabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows a failed search and lets the user search again", async () => {
    serve({
      "/api/fetchFilteredData": [
        { body: { error: "Internal Server Error" }, status: 500 },
        { body: { data: [JANE], totalRecords: 1 } },
      ],
    });
    renderDrawer();
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Search" }),
    );
    expect(await within(drawer()).findByRole("alert")).toHaveTextContent(
      "Search failed",
    );
    expect(drawer()).toHaveTextContent("Internal Server Error");

    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Search" }),
    );
    expect(
      await within(drawer()).findByRole("button", { name: "Select Jane Doe" }),
    ).toBeInTheDocument();
    expect(
      within(drawer()).queryByText("Search failed"),
    ).not.toBeInTheDocument();
  });
});

describe("CommitteeActionDrawer: voter details", () => {
  const VIEW: CommitteeAction = {
    kind: "view-voter-details",
    committee: REF,
    memberId: "V-SEATED",
  };
  const SAM_RECORD = {
    ...SAM,
    party: "DEM",
    gender: "M",
    email: "sam@voterfile.example",
    telephone: "555-0000",
  };
  const withContact = (): CommitteeDetailResponse => {
    const d = detail();
    return {
      ...d,
      rows: [
        {
          ...SEATED,
          contact: { email: "sam@submitted.example", phone: "555-9999" },
        },
        VACANT,
      ],
    };
  };

  it("loads the member's voter record by VRCNUM and shows it read-only", async () => {
    const fetchMock = serve({
      "/api/fetchFilteredData": [
        { body: { data: [SAM_RECORD], totalRecords: 1 } },
      ],
    });
    const { onClose, onComplete } = renderDrawer({
      role: PrivilegeLevel.Leader,
      action: VIEW,
    });

    expect(
      within(drawer()).getByRole("heading", {
        level: 2,
        name: "Voter details",
      }),
    ).toBeInTheDocument();
    expect(
      await within(drawer()).findByRole("heading", {
        level: 3,
        name: "Sam Seated",
      }),
    ).toBeInTheDocument();
    expect(
      bodyOf(callsTo(fetchMock, "/api/fetchFilteredData")[0]),
    ).toMatchObject({
      searchQuery: [{ field: "VRCNUM", values: ["V-SEATED"] }],
      page: 1,
      pageSize: 1,
    });

    // The footer's Close (the sheet's corner X shares the name).
    const [footerClose] = within(drawer()).getAllByRole("button", {
      name: "Close",
    });
    await userEvent.click(footerClose!);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("prefers the roster's submission contact for an Admin", async () => {
    serve({ "/api/fetchFilteredData": [{ body: { data: [SAM_RECORD] } }] });
    renderDrawer({ action: VIEW, committeeDetail: withContact() });
    expect(
      await within(drawer()).findByText("sam@submitted.example"),
    ).toBeInTheDocument();
    expect(
      within(drawer()).queryByText("sam@voterfile.example"),
    ).not.toBeInTheDocument();
  });

  it("ignores the roster contact for a Developer acting below Admin", async () => {
    serve({ "/api/fetchFilteredData": [{ body: { data: [SAM_RECORD] } }] });
    renderDrawer({
      role: PrivilegeLevel.Leader,
      action: VIEW,
      committeeDetail: withContact(),
    });
    await within(drawer()).findByRole("heading", { name: "Sam Seated" });
    expect(
      within(drawer()).queryByText("sam@submitted.example"),
    ).not.toBeInTheDocument();
  });

  it("shows the committee address", async () => {
    serve({
      "/api/fetchFilteredData": [
        {
          body: { data: [{ ...SAM_RECORD, addressForCommittee: "PO Box 12" }] },
        },
      ],
    });
    renderDrawer({ action: VIEW });
    expect(await within(drawer()).findByText("PO Box 12")).toBeInTheDocument();
  });

  it("says when the record is missing", async () => {
    serve({ "/api/fetchFilteredData": [{ body: { data: [] } }] });
    renderDrawer({ action: VIEW });
    expect(
      await within(drawer()).findByText("No voter record found for V-SEATED."),
    ).toBeInTheDocument();
  });

  it("shows the server's error", async () => {
    serve({
      "/api/fetchFilteredData": [
        { body: { error: "Internal Server Error" }, status: 500 },
      ],
    });
    renderDrawer({ action: VIEW });
    expect(await within(drawer()).findByRole("alert")).toHaveTextContent(
      "Internal Server Error",
    );
  });
});

// --- Exit Reports (leader-feedback-2026-11 ticket 01) ------------------------------

const REPORT_EXIT: CommitteeAction = {
  kind: "report-exit",
  committee: REF,
  memberId: "V-SEATED",
};
const REPORTED_AT = "2026-10-30T15:04:05.678Z";

/** Fills a Deceased removal and submits it, which opens the instructions. */
async function reportRemoval() {
  await userEvent.click(within(drawer()).getByLabelText("Should be removed"));
  await chooseSelectOption(
    within(drawer()).getByLabelText(/^Reason/),
    "Deceased",
  );
  await userEvent.click(
    within(drawer()).getByRole("button", { name: "Report" }),
  );
}

describe("CommitteeActionDrawer: report an exit (Leader)", () => {
  it("shows the Admin's instructions with links before sending the report", async () => {
    const fetchMock = serve({
      "/api/committee/exit-instructions": [
        { body: { text: "Send the letter to stephen@example.org." } },
      ],
      "/api/committee/exitReport": [
        { status: 201, body: { success: true, exitReportedAt: REPORTED_AT } },
      ],
    });
    const { onComplete } = renderDrawer({
      role: PrivilegeLevel.Leader,
      action: REPORT_EXIT,
    });

    expect(
      within(drawer()).getByRole("heading", {
        level: 2,
        name: "Report resignation or removal",
      }),
    ).toBeInTheDocument();
    const report = within(drawer()).getByRole("button", { name: "Report" });
    expect(report).toBeDisabled();

    await userEvent.click(within(drawer()).getByLabelText("Resigned"));
    // The Admin confirms as reported, so a resignation needs both (SRS §6.5).
    expect(hint()).toHaveTextContent(
      "Enter the date the resignation was received.",
    );
    expect(hint()).toHaveTextContent("Choose how it was received.");
    expect(within(drawer()).queryByLabelText(/Reason/)).not.toBeInTheDocument();
    await userEvent.type(
      within(drawer()).getByLabelText("Date resignation received (required)"),
      "2026-10-29",
    );
    await userEvent.click(
      within(drawer()).getByRole("radio", { name: "Email" }),
    );
    expect(report).toBeEnabled();
    await userEvent.click(report);

    const dialog = await screen.findByRole("alertdialog");
    const link = await within(dialog).findByRole("link", {
      name: "stephen@example.org",
    });
    expect(link).toHaveAttribute("href", "mailto:stephen@example.org");
    expect(callsTo(fetchMock, "/api/committee/exitReport")).toHaveLength(0);

    await userEvent.click(
      within(dialog).getByRole("button", { name: "I understand, send report" }),
    );

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(bodyOf(callsTo(fetchMock, "/api/committee/exitReport")[0])).toEqual({
      cityTown: "GREECE",
      legDistrict: 1,
      electionDistrict: 5,
      memberId: "V-SEATED",
      kind: "RESIGNATION",
      resignationDateReceived: "2026-10-29",
      resignationMethod: "EMAIL",
    });
    // The member stays ACTIVE until an Admin confirms the Exit Report.
    expect(captured("committee_member_removed")).toEqual([]);
    expect(captured("exit_report_submitted")).toEqual([
      { kind: "RESIGNATION", outcome: "success", reason: null },
    ]);
  });

  it("asks for a reason again when the Leader switches from resignation to removal", async () => {
    serve({});
    renderDrawer({ role: PrivilegeLevel.Leader, action: REPORT_EXIT });

    await userEvent.click(within(drawer()).getByLabelText("Resigned"));
    expect(within(drawer()).queryByLabelText(/Reason/)).not.toBeInTheDocument();
    await userEvent.click(within(drawer()).getByLabelText("Should be removed"));
    expect(
      within(drawer()).getByLabelText("Reason for removal (required)"),
    ).toBeInTheDocument();
    expect(
      within(drawer()).queryByLabelText(/Date resignation received/),
    ).not.toBeInTheDocument();
    expect(hint()).toHaveTextContent("Choose a reason.");
  });

  it("still sends the report when no instructions are set, and Go back sends nothing", async () => {
    const fetchMock = serve({
      "/api/committee/exit-instructions": [{ body: { text: null } }],
      "/api/committee/exitReport": [
        { status: 201, body: { success: true, exitReportedAt: REPORTED_AT } },
      ],
    });
    const { onComplete } = renderDrawer({
      role: PrivilegeLevel.RequestAccess,
      action: REPORT_EXIT,
    });

    await userEvent.click(within(drawer()).getByLabelText("Should be removed"));
    await chooseSelectOption(
      within(drawer()).getByLabelText(/^Reason/),
      "Deceased",
    );
    // Resignation details apply only to a resignation.
    expect(
      within(drawer()).queryByLabelText(/Date resignation received/),
    ).not.toBeInTheDocument();

    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Report" }),
    );
    let dialog = await screen.findByRole("alertdialog");
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", {
          name: "I understand, send report",
        }),
      ).toBeEnabled(),
    );
    expect(
      within(dialog).queryByTestId("exit-instructions"),
    ).not.toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Go back" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(callsTo(fetchMock, "/api/committee/exitReport")).toHaveLength(0);

    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Report" }),
    );
    dialog = await screen.findByRole("alertdialog");
    const send = within(dialog).getByRole("button", {
      name: "I understand, send report",
    });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    // Prefetched with the form, then refreshed on each opening, so an Admin's
    // edit is never missed.
    expect(callsTo(fetchMock, "/api/committee/exit-instructions")).toHaveLength(
      3,
    );
    expect(
      bodyOf(callsTo(fetchMock, "/api/committee/exitReport")[0]),
    ).toMatchObject({
      kind: "REMOVAL",
      removalReason: "DECEASED",
    });
    expect(captured("exit_report_submitted")).toEqual([
      { kind: "REMOVAL", outcome: "success", reason: "DECEASED" },
    ]);
  });

  it("keeps submission blocked when the current instructions cannot be loaded", async () => {
    const fetchMock = serve({
      "/api/committee/exit-instructions": [
        { status: 503, body: { error: "Instructions unavailable" } },
      ],
    });
    renderDrawer({ role: PrivilegeLevel.Leader, action: REPORT_EXIT });

    await userEvent.click(within(drawer()).getByLabelText("Should be removed"));
    await chooseSelectOption(
      within(drawer()).getByLabelText(/^Reason/),
      "Deceased",
    );
    await userEvent.click(
      within(drawer()).getByRole("button", { name: "Report" }),
    );

    const dialog = await screen.findByRole("alertdialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Instructions unavailable",
    );
    expect(
      within(dialog).getByRole("button", {
        name: "I understand, send report",
      }),
    ).toBeDisabled();
    expect(callsTo(fetchMock, "/api/committee/exitReport")).toHaveLength(0);
  });

  it("shows the prefetched instructions at once and swaps in an Admin's edit", async () => {
    let releaseRefresh = () => undefined as void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const fetchMock = serve({
      "/api/committee/exit-instructions": [
        { body: { text: "Call the county office." } },
        { body: { text: "Email the county office." }, gate: refreshGate },
      ],
    });
    renderDrawer({ role: PrivilegeLevel.Leader, action: REPORT_EXIT });

    // Fetched as soon as the form opens, before the Leader submits.
    await waitFor(() =>
      expect(cachedExitInstructions()).toBe("Call the county office."),
    );
    await reportRemoval();

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByTestId("exit-instructions")).toHaveTextContent(
      "Call the county office.",
    );
    expect(
      within(dialog).queryByText("Loading instructions…"),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "I understand, send report" }),
    ).toBeEnabled();
    expect(callsTo(fetchMock, "/api/committee/exit-instructions")).toHaveLength(
      2,
    );

    releaseRefresh();
    expect(
      await within(dialog).findByText("Email the county office."),
    ).toBeInTheDocument();
  });

  it("keeps the prefetched instructions when the refresh fails", async () => {
    const fetchMock = serve({
      "/api/committee/exit-instructions": [
        { body: { text: "Call the county office." } },
        { status: 503, body: { error: "Instructions unavailable" } },
      ],
    });
    renderDrawer({ role: PrivilegeLevel.Leader, action: REPORT_EXIT });

    await waitFor(() =>
      expect(cachedExitInstructions()).toBe("Call the county office."),
    );
    await reportRemoval();

    const dialog = await screen.findByRole("alertdialog");
    await waitFor(() =>
      expect(
        callsTo(fetchMock, "/api/committee/exit-instructions"),
      ).toHaveLength(2),
    );
    // Let the failed refresh settle, including any render it schedules.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(within(dialog).getByTestId("exit-instructions")).toHaveTextContent(
      "Call the county office.",
    );
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "I understand, send report" }),
    ).toBeEnabled();
  });

  it("is not offered to an acting Admin, who exits members directly", () => {
    renderDrawer({ role: PrivilegeLevel.Admin, action: REPORT_EXIT });
    expect(drawer()).toHaveTextContent(
      "Your role can't change this committee.",
    );
  });
});
