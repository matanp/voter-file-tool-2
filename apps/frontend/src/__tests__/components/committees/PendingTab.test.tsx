/**
 * Pending tab (ticket 10, plan §7.2): submitted candidates with submitter,
 * date, eligibility status and warnings; Admin accept/reject through
 * `handleRequest` with in-flight, disabled and error states; Leaders read-only.
 */
import { calendarDateSchema } from "@voter-file-tool/shared-validators";
import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";

import { PendingTab } from "~/app/committees/workspace/tabs/PendingTab";
import {
  CREATE_MEETING_URL,
  MEETINGS_URL,
} from "~/app/committees/workspace/meetings/useMeetingOptions";
import { GlobalContext } from "~/components/providers/GlobalContext";
import type {
  CommitteeDetailResponse,
  PendingExitReport,
  PendingMembership,
} from "~/lib/validations/committee";
import { installFetchMock } from "../../utils/mocks";

jest.mock("~/components/providers/GlobalContext", () => {
  const { createContext } = jest.requireActual<typeof React>("react");
  return {
    GlobalContext: createContext({
      actingPrivilege: "Admin",
      setActingPrivilege: () => undefined,
    }),
  };
});

// --- Fixtures ------------------------------------------------------------------

const ADMIN_SUBMISSION: PendingMembership = {
  membershipId: "m-1",
  voterRecordId: "VR001",
  firstName: "Jane",
  middleInitial: null,
  lastName: "Doe",
  suffixName: null,
  submittedAt: "2026-03-02T15:00:00.000Z",
  isOwnSubmission: false,
  replacementFor: {
    voterRecordId: "VR009",
    firstName: "Old",
    middleInitial: null,
    lastName: "Member",
    suffixName: null,
  },
  replacementExitReport: null,
  submittedBy: { id: "u-1", name: "Lee Leader" },
  requestNotes: "Met at the caucus",
  eligibilityWarnings: [
    {
      code: "RECENT_RESIGNATION",
      message: "Resigned from a committee recently.",
    },
  ],
  contact: { email: null, phone: null },
};

const SECOND_SUBMISSION: PendingMembership = {
  membershipId: "m-2",
  voterRecordId: "VR002",
  firstName: "Sam",
  middleInitial: null,
  lastName: "Roe",
  suffixName: null,
  submittedAt: "2026-04-10T15:00:00.000Z",
  isOwnSubmission: false,
  replacementFor: null,
  replacementExitReport: null,
  submittedBy: { id: "u-2", name: null },
  eligibilityWarnings: [],
  contact: { email: null, phone: null },
};

/** What a Leader receives: the Admin-only keys are absent. */
const LEADER_SUBMISSION: PendingMembership = {
  membershipId: "m-1",
  voterRecordId: "VR001",
  firstName: "Jane",
  middleInitial: null,
  lastName: "Doe",
  suffixName: null,
  submittedAt: "2026-03-02T15:00:00.000Z",
  isOwnSubmission: true,
  replacementFor: null,
  replacementExitReport: null,
};

function detailWith(pending: PendingMembership[]): CommitteeDetailResponse {
  const rollup = {
    committeeListId: 2,
    cityTown: "GREECE",
    legDistrict: 1,
    electionDistrict: 2,
    filled: 2,
    totalSeats: 4,
    unassignedCount: 0,
    pendingCount: pending.length,
    designationWeight: null,
    missingWeightSeatNumbers: [],
  };
  return {
    committee: {
      committeeListId: 2,
      cityTown: "GREECE",
      legDistrict: 1,
      electionDistrict: 2,
      termId: "term-1",
      ltedWeight: null,
      assemblyDistrict: "134",
    },
    term: {
      id: "term-1",
      label: "2024–2026",
      startDate: calendarDateSchema.parse("2024-01-01"),
      endDate: calendarDateSchema.parse("2026-12-31"),
    },
    maxSeatsPerLted: 4,
    requireAssemblyDistrictMatch: true,
    rollup,
    rows: [],
    designationWeightSummary: {
      totalWeight: 0,
      totalContributingSeats: 0,
      seats: [],
      missingWeightSeatNumbers: [],
    },
    pending,
    pendingExitReports: [],
    history: { events: [], hasMore: false },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: "",
    headers: { get: () => "application/json" },
    json: async () => body,
  } as unknown as Response;
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const MEETINGS = {
  meetings: [
    {
      id: "meet-2",
      meetingDate: "2026-05-01",
      meetingType: "EXECUTIVE_COMMITTEE",
      notes: null,
      createdBy: null,
      createdAt: "2026-04-20T00:00:00.000Z",
      membershipCount: 0,
    },
    {
      id: "meet-1",
      meetingDate: "2026-03-15",
      meetingType: "OTHER",
      notes: null,
      createdBy: null,
      createdAt: "2026-03-01T00:00:00.000Z",
      membershipCount: 3,
    },
  ],
  total: 2,
  page: 1,
  limit: 20,
};

type Handler = (body: Record<string, unknown>) => Promise<Response> | Response;

/** Serves the meetings list and `handleRequest` (through `onDecision`). */
function serve(onDecision: Handler = () => jsonResponse({ message: "ok" })) {
  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === MEETINGS_URL) return jsonResponse(MEETINGS);
    if (url === "/api/committee/handleRequest") {
      return onDecision(JSON.parse(String(init?.body)) as Record<string, unknown>);
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const decisionBodies = (fetchMock: jest.Mock) =>
  fetchMock.mock.calls
    .filter(([input]) => String(input) === "/api/committee/handleRequest")
    .map(([, init]: [unknown, RequestInit]) => JSON.parse(String(init.body)) as unknown);

function renderTab(pending: PendingMembership[], role: PrivilegeLevel = PrivilegeLevel.Admin) {
  const onRefresh = jest.fn();
  render(
    <GlobalContext.Provider value={{ actingPrivilege: role, setActingPrivilege: () => undefined }}>
      <PendingTab onAction={jest.fn()} detail={detailWith(pending)} onRefresh={onRefresh} />
    </GlobalContext.Provider>,
  );
  return { onRefresh };
}

const item = (name: string) => screen.getByRole("listitem", { name: new RegExp(name) });

beforeEach(() => {
  jest.clearAllMocks();
});

// --- Admin -----------------------------------------------------------------------

describe("PendingTab (Admin)", () => {
  it("lists submissions oldest first with submitter, date, eligibility and warnings", () => {
    serve();
    renderTab([ADMIN_SUBMISSION, SECOND_SUBMISSION]);

    expect(screen.getByRole("heading", { level: 3, name: "Pending" })).toBeInTheDocument();
    const items = Array.from(screen.getByRole("list", { name: "Pending submissions" }).children);
    expect(items.map((li) => li.querySelector("p")?.textContent)).toEqual([
      "Jane Doe · VRCNUM VR001",
      "Sam Roe · VRCNUM VR002",
    ]);

    const jane = item("Jane Doe");
    expect(jane).toHaveTextContent("Submitted Mar 2, 2026 by Lee Leader");
    expect(jane).toHaveTextContent("Replaces Old Member");
    expect(jane).toHaveTextContent("Notes: Met at the caucus");
    expect(jane).toHaveTextContent("Eligibility: 1 warning at submission");
    expect(jane).toHaveTextContent("Resigned from a committee recently.");

    const sam = item("Sam Roe");
    expect(sam).toHaveTextContent("Submitted Apr 10, 2026 by an unnamed user");
    expect(sam).toHaveTextContent("Eligibility: no warnings at submission");
  });

  it("dates an evening submission by its App Time Zone day, not UTC's", () => {
    serve();
    // 9pm Eastern on Nov 17, 02:00 UTC on Nov 18.
    renderTab([{ ...ADMIN_SUBMISSION, submittedAt: "2026-11-18T02:00:00.000Z" }]);

    expect(item("Jane Doe")).toHaveTextContent("Submitted Nov 17, 2026 by Lee Leader");
  });

  it("links to the bulk review queue", () => {
    serve();
    renderTab([ADMIN_SUBMISSION]);
    expect(screen.getByRole("link", { name: "Review all pending requests" })).toHaveAttribute(
      "href",
      "/committees/requests",
    );
  });

  it("shows an empty state", () => {
    serve();
    renderTab([]);
    expect(screen.getByText("No pending submissions for this committee.")).toBeInTheDocument();
  });

  it("rejects: disables the controls while in flight, then announces and refreshes", async () => {
    const gate = deferred<Response>();
    const fetchMock = serve(() => gate.promise);
    const { onRefresh } = renderTab([ADMIN_SUBMISSION, SECOND_SUBMISSION]);

    await userEvent.click(within(item("Jane Doe")).getByRole("button", { name: "Reject Jane Doe" }));

    const rejecting = within(item("Jane Doe")).getByRole("button", {
      name: "Rejecting Jane Doe",
    });
    expect(rejecting).toBeDisabled();
    expect(within(item("Jane Doe")).getByRole("button", { name: "Accept Jane Doe" })).toBeDisabled();
    // Other submissions stay actionable.
    expect(within(item("Sam Roe")).getByRole("button", { name: "Reject Sam Roe" })).toBeEnabled();
    expect(onRefresh).not.toHaveBeenCalled();

    gate.resolve(jsonResponse({ message: "Request rejected" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Rejected Jane Doe."));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(decisionBodies(fetchMock)).toEqual([{ membershipId: "m-1", acceptOrReject: "reject" }]);
    // Until the refreshed detail drops it, the item cannot be decided again.
    expect(within(item("Jane Doe")).queryByRole("button")).not.toBeInTheDocument();
    expect(item("Jane Doe")).toHaveTextContent("Rejected. Updating…");
  });

  it("accepts at a chosen meeting record", async () => {
    const fetchMock = serve(() => jsonResponse({ message: "Request accepted" }));
    const { onRefresh } = renderTab([ADMIN_SUBMISSION]);

    await userEvent.click(screen.getByRole("button", { name: "Accept Jane Doe" }));

    const meeting = screen.getByRole("combobox", { name: "Meeting" });
    await waitFor(() => expect(meeting).toBeEnabled());
    const confirm = screen.getByRole("button", { name: "Confirm accept" });
    expect(confirm).toBeDisabled();
    expect(
      within(meeting)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "Choose a meeting…",
      "May 1, 2026 · Executive committee",
      "Mar 15, 2026 · Other meeting",
      "New meeting…",
    ]);

    await userEvent.selectOptions(meeting, "meet-1");
    await userEvent.click(confirm);

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Accepted Jane Doe."));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(decisionBodies(fetchMock)).toEqual([
      {
        membershipId: "m-1",
        acceptOrReject: "accept",
        meetingRecordId: "meet-1",
      },
    ]);
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === MEETINGS_URL)).toHaveLength(1);
  });

  it("shows the server's error on a failed reject and re-enables the controls", async () => {
    serve(() => jsonResponse({ error: "This membership is not in a pending (SUBMITTED) state" }, 400));
    const { onRefresh } = renderTab([ADMIN_SUBMISSION]);

    await userEvent.click(screen.getByRole("button", { name: "Reject Jane Doe" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not reject: This membership is not in a pending (SUBMITTED) state",
    );
    expect(screen.getByRole("button", { name: "Reject Jane Doe" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Accept Jane Doe" })).toBeEnabled();
    expect(onRefresh).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("explains hard-stop ineligibility when an accept is refused", async () => {
    serve(() => jsonResponse({ error: "INELIGIBLE", reasons: ["CAPACITY"] }, 422));
    const { onRefresh } = renderTab([ADMIN_SUBMISSION]);

    await userEvent.click(screen.getByRole("button", { name: "Accept Jane Doe" }));
    const meeting = screen.getByRole("combobox", { name: "Meeting" });
    await waitFor(() => expect(meeting).toBeEnabled());
    await userEvent.selectOptions(meeting, "meet-2");
    await userEvent.click(screen.getByRole("button", { name: "Confirm accept" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cannot accept: Committee is at capacity (no open seats).",
    );
    expect(screen.getByRole("button", { name: "Confirm accept" })).toBeEnabled();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("reports a failed meeting list and retries it", async () => {
    let failMeetings = true;
    const fetchMock = jest.fn(async (input: RequestInfo | URL) =>
      String(input) === MEETINGS_URL && failMeetings
        ? jsonResponse({ error: "boom" }, 500)
        : jsonResponse(MEETINGS),
    );
    global.fetch = fetchMock as unknown as typeof fetch;
    renderTab([ADMIN_SUBMISSION]);

    await userEvent.click(screen.getByRole("button", { name: "Accept Jane Doe" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load meetings (status 500)");
    expect(screen.getByRole("button", { name: "Confirm accept" })).toBeDisabled();

    failMeetings = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Meeting" })).toBeEnabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("creates a meeting inline from an empty list and accepts at it", async () => {
    const created = {
      id: "meet-new",
      meetingDate: "2026-06-03",
      meetingType: "OTHER",
      notes: "Special session",
    };
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === MEETINGS_URL) return jsonResponse({ ...MEETINGS, meetings: [], total: 0 });
      if (url === CREATE_MEETING_URL && init?.method === "POST") {
        return jsonResponse({ meeting: created }, 201);
      }
      if (url === "/api/committee/handleRequest") return jsonResponse({ message: "ok" });
      throw new Error(`unexpected fetch ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    const { onRefresh } = renderTab([ADMIN_SUBMISSION, SECOND_SUBMISSION]);

    await userEvent.click(screen.getByRole("button", { name: "Accept Jane Doe" }));
    const meeting = screen.getByRole("combobox", { name: "Meeting" });
    await waitFor(() => expect(meeting).toBeEnabled());
    // No dead end: an empty list offers only the new-meeting choice.
    expect(within(meeting).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Choose a meeting…",
      "New meeting…",
    ]);
    expect(screen.queryByText(/No meeting records yet/)).not.toBeInTheDocument();

    await userEvent.selectOptions(meeting, "New meeting…");
    const step = screen.getByRole("group", { name: "New meeting" });
    const date = within(step).getByLabelText("Meeting date");
    expect(date).toHaveFocus();

    // The date is required, and says so beside the field.
    await userEvent.click(within(step).getByRole("button", { name: "Create meeting" }));
    expect(date).toHaveAttribute("aria-invalid", "true");
    expect(date).toHaveAccessibleDescription("Enter the meeting date.");

    await userEvent.type(date, "2026-06-03");
    await userEvent.click(within(step).getByRole("radio", { name: "Other meeting" }));
    await userEvent.type(within(step).getByLabelText("Notes (optional)"), "Special session");
    await userEvent.click(within(step).getByRole("button", { name: "Create meeting" }));

    await waitFor(() => expect(meeting).toHaveValue("meet-new"));
    expect(screen.queryByRole("group", { name: "New meeting" })).not.toBeInTheDocument();
    expect(meeting).toHaveFocus();
    const createCall = fetchMock.mock.calls.find(([u]) => String(u) === CREATE_MEETING_URL);
    expect(JSON.parse(String(createCall?.[1]?.body))).toEqual({
      meetingDate: "2026-06-03",
      meetingType: "OTHER",
      notes: "Special session",
    });

    // Another accept on the tab shares the list and offers the new meeting.
    await userEvent.click(screen.getByRole("button", { name: "Accept Sam Roe" }));
    const samMeeting = within(item("Sam Roe")).getByRole("combobox", { name: "Meeting" });
    expect(within(samMeeting).getByRole("option", { name: "Jun 3, 2026 · Other meeting" })).toBeInTheDocument();

    await userEvent.click(within(item("Jane Doe")).getByRole("button", { name: "Confirm accept" }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    expect(decisionBodies(fetchMock)).toEqual([
      { membershipId: "m-1", acceptOrReject: "accept", meetingRecordId: "meet-new" },
    ]);
  });

  it("shows a failed create inline and returns to the picker on Cancel", async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === MEETINGS_URL) return jsonResponse(MEETINGS);
      if (url === CREATE_MEETING_URL && init?.method === "POST") {
        return jsonResponse({ error: "Internal server error" }, 500);
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    renderTab([ADMIN_SUBMISSION]);

    await userEvent.click(screen.getByRole("button", { name: "Accept Jane Doe" }));
    const meeting = screen.getByRole("combobox", { name: "Meeting" });
    await waitFor(() => expect(meeting).toBeEnabled());
    await userEvent.selectOptions(meeting, "meet-1");
    await userEvent.selectOptions(meeting, "New meeting…");
    // The picker stays usable and says what's happening; the create step has
    // the only Create and Cancel, so the accept row steps aside.
    expect(meeting).toBeEnabled();
    expect(meeting).toHaveDisplayValue("New meeting…");
    expect(screen.queryByRole("button", { name: "Confirm accept" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);

    const step = screen.getByRole("group", { name: "New meeting" });
    await userEvent.type(within(step).getByLabelText("Meeting date"), "2026-06-03");
    await userEvent.click(within(step).getByRole("button", { name: "Create meeting" }));
    expect(await within(step).findByRole("alert")).toHaveTextContent(
      "Could not create the meeting: Internal server error",
    );

    await userEvent.click(within(step).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "New meeting" })).not.toBeInTheDocument();
    // Cancel restores the earlier choice and focus.
    expect(meeting).toHaveValue("meet-1");
    expect(meeting).toHaveFocus();
    expect(screen.getByRole("button", { name: "Confirm accept" })).toBeEnabled();
  });

  it("closes the create step and takes the choice when another meeting is picked", async () => {
    serve();
    renderTab([ADMIN_SUBMISSION]);

    await userEvent.click(screen.getByRole("button", { name: "Accept Jane Doe" }));
    const meeting = screen.getByRole("combobox", { name: "Meeting" });
    await waitFor(() => expect(meeting).toBeEnabled());
    await userEvent.selectOptions(meeting, "New meeting…");
    expect(screen.getByRole("group", { name: "New meeting" })).toBeInTheDocument();

    await userEvent.selectOptions(meeting, "meet-2");
    expect(screen.queryByRole("group", { name: "New meeting" })).not.toBeInTheDocument();
    expect(meeting).toHaveValue("meet-2");
    expect(screen.getByRole("button", { name: "Confirm accept" })).toBeEnabled();
  });
});

// --- Leader ----------------------------------------------------------------------

describe("PendingTab (Leader)", () => {
  it("shows the jurisdiction's submissions read-only, without controls or Admin context", () => {
    const fetchMock = serve();
    renderTab([LEADER_SUBMISSION], PrivilegeLevel.Leader);

    const jane = item("Jane Doe");
    expect(jane).toHaveTextContent("Submitted Mar 2, 2026 by you");
    expect(jane).not.toHaveTextContent("Eligibility");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Review all pending requests" })).not.toBeInTheDocument();
    expect(screen.getByText(/awaiting Admin review/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("follows actingPrivilege: a Developer acting as Leader gets no controls or Admin context", () => {
    serve();
    // The server sent Admin-only keys (real privilege), but the UI acts as Leader.
    renderTab([ADMIN_SUBMISSION], PrivilegeLevel.Leader);

    const jane = item("Jane Doe");
    expect(jane).not.toHaveTextContent("Lee Leader");
    expect(jane).not.toHaveTextContent("Met at the caucus");
    expect(jane).not.toHaveTextContent("Resigned from a committee recently.");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

// --- Exit Reports ------------------------------------------------------------------

const REPORTED_AT = "2026-10-30T15:04:05.678Z";

const ADMIN_EXIT_REPORT: PendingExitReport = {
  membershipId: "m-rep",
  voterRecordId: "VR100",
  firstName: "Rita",
  middleInitial: null,
  lastName: "Reported",
  suffixName: null,
  seatNumber: 3,
  kind: "RESIGNATION",
  reportedAt: REPORTED_AT,
  isOwnReport: false,
  complete: true,
  replacement: null,
  reportedBy: { id: "u-1", name: "Lee Leader" },
  removalReason: null,
  removalNotes: "Moving to Ohio",
  resignationDateReceived: calendarDateSchema.parse("2026-10-29"),
  resignationMethod: "EMAIL",
  letter: null,
};

/** What a Leader receives: the Admin-only keys are absent. */
const LEADER_EXIT_REPORT: PendingExitReport = {
  membershipId: "m-rep",
  voterRecordId: "VR100",
  firstName: "Rita",
  middleInitial: null,
  lastName: "Reported",
  suffixName: null,
  seatNumber: 3,
  kind: "RESIGNATION",
  reportedAt: REPORTED_AT,
  isOwnReport: true,
  complete: true,
  letter: null,
  replacement: null,
};

function renderWithExitReports(reports: PendingExitReport[], role: PrivilegeLevel = PrivilegeLevel.Admin) {
  const onRefresh = jest.fn();
  render(
    <GlobalContext.Provider value={{ actingPrivilege: role, setActingPrivilege: () => undefined }}>
      <PendingTab
        onAction={jest.fn()}
        detail={{ ...detailWith([]), pendingExitReports: reports }}
        onRefresh={onRefresh}
      />
    </GlobalContext.Provider>,
  );
  return { onRefresh };
}

describe("PendingTab: reported exits", () => {
  it("shows an Admin the report's details, with no reason on a resignation", () => {
    serve();
    renderWithExitReports([ADMIN_EXIT_REPORT]);

    const rita = within(screen.getByRole("list", { name: "Reported exits" })).getByRole("listitem", {
      name: /Rita Reported/,
    });
    expect(within(rita).getByText("Resignation")).toBeInTheDocument();
    expect(rita).toHaveTextContent("Reported Oct 30, 2026 by Lee Leader");
    expect(rita).not.toHaveTextContent("Reason:");
    expect(rita).toHaveTextContent("Notes: Moving to Ohio");
    expect(rita).toHaveTextContent("Received: Oct 29, 2026 by email");
  });

  it.each([
    ["a date and mail", { resignationMethod: "MAIL" as const }, "Received: Oct 29, 2026 by mail"],
    ["a date only", { resignationMethod: null }, "Received: Oct 29, 2026"],
    ["a method only", { resignationDateReceived: null }, "Received: date not given by email"],
    ["neither", { resignationDateReceived: null, resignationMethod: null }, null],
  ])("says how a resignation was received, given %s", (_case, received, expected) => {
    serve();
    renderWithExitReports([{ ...ADMIN_EXIT_REPORT, ...received }]);

    const line = screen.queryByText("Received:")?.closest("p")?.textContent ?? null;
    expect(line).toBe(expected);
  });

  it("shows a removal's reason", () => {
    serve();
    renderWithExitReports([
      {
        ...ADMIN_EXIT_REPORT,
        kind: "REMOVAL",
        removalReason: "DECEASED",
        resignationDateReceived: null,
        resignationMethod: null,
      },
    ]);
    const rita = screen.getByRole("listitem", { name: /Rita Reported/ });
    expect(within(rita).getByText("Removal")).toBeInTheDocument();
    expect(rita).toHaveTextContent(/Reported Oct 30, 2026/);
    expect(rita).toHaveTextContent("Reason: Deceased");
  });

  it("confirms exactly as reported after a second step, echoing the report the Admin saw", async () => {
    const fetchMock = installFetchMock(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({ success: true }),
    );
    const { onRefresh } = renderWithExitReports([ADMIN_EXIT_REPORT]);

    await userEvent.click(
      screen.getByRole("button", { name: "Confirm resignation of Rita Reported" }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent(/Record this resignation exactly as reported\?/);
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm resignation" }));

    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/committee/exitReport/confirm",
      expect.objectContaining({ method: "POST" }),
    );
    const init = fetchMock.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toEqual({
      membershipId: "m-rep",
      exitReportedAt: REPORTED_AT,
    });
    expect(screen.getByRole("status")).toHaveTextContent("Confirmed the resignation of Rita Reported.");
  });

  it("sends an optional confirmation note from the modal", async () => {
    const fetchMock = installFetchMock(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({ success: true }),
    );
    const { onRefresh } = renderWithExitReports([ADMIN_EXIT_REPORT]);

    await userEvent.click(
      screen.getByRole("button", { name: "Confirm resignation of Rita Reported" }),
    );
    const dialog = screen.getByRole("alertdialog");
    await userEvent.type(within(dialog).getByLabelText("Note (optional)"), "Letter on file");
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm resignation" }));

    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    const init = fetchMock.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toEqual({
      membershipId: "m-rep",
      exitReportedAt: REPORTED_AT,
      note: "Letter on file",
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("shows the server's error on a failed confirm", async () => {
    installFetchMock(async () =>
      jsonResponse({ success: false, error: "This member changed, refresh." }, 409),
    );
    const { onRefresh } = renderWithExitReports([ADMIN_EXIT_REPORT]);

    await userEvent.click(
      screen.getByRole("button", { name: "Confirm resignation of Rita Reported" }),
    );
    const dialog = screen.getByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm resignation" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Could not confirm: This member changed, refresh.",
    );
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("rejects with an optional note, echoing the report the Admin saw, then refreshes", async () => {
    const fetchMock = installFetchMock(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({ success: true }),
    );
    const { onRefresh } = renderWithExitReports([ADMIN_EXIT_REPORT]);

    await userEvent.click(
      screen.getByRole("button", {
        name: "Reject resignation report for Rita Reported",
      }),
    );
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent(/the Leader can report the resignation again/);
    // The default (black) style shared with "Confirm resignation", not outline.
    expect(within(dialog).getByRole("button", { name: "Yes, reject report" })).toHaveClass("bg-slate-900");
    await userEvent.type(within(dialog).getByLabelText("Note (optional)"), "No letter received");
    await userEvent.click(within(dialog).getByRole("button", { name: "Yes, reject report" }));

    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/committee/exitReport/reject",
      expect.objectContaining({ method: "POST" }),
    );
    const init = fetchMock.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toEqual({
      membershipId: "m-rep",
      exitReportedAt: REPORTED_AT,
      note: "No letter received",
    });
    expect(screen.getByRole("status")).toHaveTextContent("Rejected the exit report for Rita Reported.");
  });

  it("shows the server's 409 when the report changed", async () => {
    installFetchMock(async () =>
      jsonResponse({ success: false, error: "This member changed, refresh." }, 409),
    );
    const { onRefresh } = renderWithExitReports([ADMIN_EXIT_REPORT]);

    await userEvent.click(
      screen.getByRole("button", {
        name: "Reject resignation report for Rita Reported",
      }),
    );
    const dialog = screen.getByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Yes, reject report" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Could not reject: This member changed, refresh.",
    );
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it.each([
    ["Cancel", () => userEvent.click(screen.getByRole("button", { name: "Cancel" }))],
    ["Escape", () => userEvent.keyboard("{Escape}")],
  ])("closes on %s without sending anything, returning focus to the trigger", async (_label, dismiss) => {
    const fetchMock = installFetchMock(async () => jsonResponse({ success: true }));
    renderWithExitReports([ADMIN_EXIT_REPORT]);
    const trigger = screen.getByRole("button", { name: "Confirm resignation of Rita Reported" });

    await userEvent.click(trigger);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await dismiss();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(trigger).toHaveFocus();
  });

  it("stays open and can't be dismissed while the request is in flight", async () => {
    let respond: (r: Response) => void = () => undefined;
    installFetchMock(() => new Promise<Response>((resolve) => (respond = resolve)));
    const { onRefresh } = renderWithExitReports([ADMIN_EXIT_REPORT]);

    await userEvent.click(
      screen.getByRole("button", { name: "Reject resignation report for Rita Reported" }),
    );
    const dialog = screen.getByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Yes, reject report" }));

    expect(within(dialog).getByRole("button", { name: "Rejecting…" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(within(dialog).getByLabelText("Note (optional)")).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    respond(jsonResponse({ success: true }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("starts each opening with an empty note, even when switching from confirm to reject", async () => {
    installFetchMock(async () => jsonResponse({ success: true }));
    renderWithExitReports([ADMIN_EXIT_REPORT]);

    await userEvent.click(
      screen.getByRole("button", { name: "Confirm resignation of Rita Reported" }),
    );
    await userEvent.type(screen.getByLabelText("Note (optional)"), "Draft");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await userEvent.click(
      screen.getByRole("button", { name: "Reject resignation report for Rita Reported" }),
    );
    expect(screen.getByLabelText("Note (optional)")).toHaveValue("");
  });

  it("moves focus to the Reported exits heading after a decision, since the item's buttons are gone", async () => {
    installFetchMock(async () => jsonResponse({ success: true }));
    const { onRefresh } = renderWithExitReports([ADMIN_EXIT_REPORT]);

    await userEvent.click(
      screen.getByRole("button", { name: "Confirm resignation of Rita Reported" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Confirm resignation" }));

    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Reported exits" })).toHaveFocus(),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Confirmed the resignation of Rita Reported.");
    expect(screen.getByRole("status")).not.toHaveFocus();
  });

  it("shows a Leader their jurisdiction's reports read-only", () => {
    serve();
    renderWithExitReports([LEADER_EXIT_REPORT], PrivilegeLevel.Leader);

    const rita = screen.getByRole("listitem", { name: /Rita Reported/ });
    expect(within(rita).getByText("Resignation")).toBeInTheDocument();
    expect(rita).toHaveTextContent("Reported Oct 30, 2026 by you");
    expect(within(rita).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText(/The member stays on the committee until an Admin confirms/)).toBeInTheDocument();
  });

  it("hides the controls from a Developer acting as Leader even with Admin data", () => {
    serve();
    renderWithExitReports([ADMIN_EXIT_REPORT], PrivilegeLevel.Leader);
    const rita = screen.getByRole("listitem", { name: /Rita Reported/ });
    expect(within(rita).queryByRole("button")).not.toBeInTheDocument();
    expect(rita).not.toHaveTextContent("Moving to Ohio");
  });

  it("says so when there are none", () => {
    serve();
    renderWithExitReports([]);
    expect(screen.getByText("No reported exits for this committee.")).toBeInTheDocument();
  });

  it("says so beside a submission that has no exit report nested in it", () => {
    serve();
    renderTab([ADMIN_SUBMISSION]);
    expect(screen.getByRole("heading", { name: "Reported exits" })).toBeInTheDocument();
    expect(screen.getByText("No reported exits for this committee.")).toBeInTheDocument();
  });
});

describe("PendingTab: seats", () => {
  const PAIRED: PendingExitReport = {
    ...ADMIN_EXIT_REPORT,
    membershipId: "m-old",
    firstName: "Old",
    middleInitial: null,
    lastName: "Member",
    suffixName: null,
    seatNumber: 2,
  };

  function renderSeats(detail: Partial<CommitteeDetailResponse>) {
    serve();
    render(
      <PendingTab
        onAction={jest.fn()}
        detail={{ ...detailWith([]), ...detail }}
        onRefresh={jest.fn()}
        tabLink={(tab) => ({ href: `/committees?committee=2&tab=${tab}` })}
      />,
    );
  }
  const rosterLinks = (name: string) => {
    const links = within(item(name)).getAllByRole("link", { name: /on the Roster/ });
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/committees?committee=2&tab=roster");
    }
    return links.map((link) => link.textContent);
  };

  it("links a plain add to the ED's open seats", () => {
    renderSeats({ pending: [SECOND_SUBMISSION] });
    expect(rosterLinks("Sam Roe")).toEqual(["For an open seat in ED 2 on the Roster"]);
  });

  it("says so when the ED has no open seat left", () => {
    const { rollup } = detailWith([]);
    renderSeats({ pending: [SECOND_SUBMISSION], rollup: { ...rollup, filled: 4 } });
    expect(rosterLinks("Sam Roe")).toEqual(["No open seat in ED 2 on the Roster"]);
  });

  it("links a replacement once, to the outgoing member's seat", () => {
    renderSeats({ pending: [{ ...ADMIN_SUBMISSION, replacementExitReport: PAIRED }] });
    expect(item("Jane Doe")).toHaveTextContent("Replaces Old Member · Seat 2");
    expect(rosterLinks("Jane Doe")).toEqual(["Seat 2 on the Roster"]);
  });

  it.each([
    [3, "Seat 3 on the Roster"],
    [null, "Unassigned on the Roster"],
  ])("links a reported exit to its seat (%s)", (seatNumber, text) => {
    renderSeats({ pendingExitReports: [{ ...ADMIN_EXIT_REPORT, seatNumber }] });
    expect(rosterLinks("Rita Reported")).toEqual([text]);
  });
});

describe("PendingTab: a replacement (ticket 09)", () => {
  const PAIRED_REPORT: PendingExitReport = {
    ...ADMIN_EXIT_REPORT,
    membershipId: "m-old",
    voterRecordId: "VR009",
    firstName: "Old",
    middleInitial: null,
    lastName: "Member",
    suffixName: null,
    kind: "REMOVAL",
    removalReason: "DECEASED",
    removalNotes: null,
    resignationDateReceived: null,
    resignationMethod: null,
    replacement: {
      membershipId: "m-1",
      voterRecordId: "VR001",
      firstName: "Jane",
      middleInitial: null,
      lastName: "Doe",
      suffixName: null,
    },
  };
  const REPLACEMENT: PendingMembership = {
    ...ADMIN_SUBMISSION,
    replacementExitReport: PAIRED_REPORT,
  };

  function renderReplacement({
    pendingExitReports = [PAIRED_REPORT, ADMIN_EXIT_REPORT],
    actingPrivilege = PrivilegeLevel.Admin,
  }: {
    pendingExitReports?: PendingExitReport[];
    actingPrivilege?: PrivilegeLevel;
  } = {}) {
    const onRefresh = jest.fn();
    render(
      <GlobalContext.Provider value={{ actingPrivilege, setActingPrivilege: () => undefined }}>
        <PendingTab
          onAction={jest.fn()}
          detail={{ ...detailWith([REPLACEMENT]), pendingExitReports }}
          onRefresh={onRefresh}
        />
      </GlobalContext.Provider>,
    );
    return { onRefresh };
  }

  it("shows one item: the candidate in and the outgoing member's reported exit out", () => {
    serve();
    renderReplacement();

    const submissions = screen.getByRole("list", { name: "Pending submissions" });
    const jane = within(submissions).getByRole("listitem", { name: /Jane Doe/ });
    const leaving = within(jane).getByRole("region", { name: "Leaving: Old Member" });
    expect(leaving).toHaveTextContent("Removal");
    expect(leaving).toHaveTextContent("Reason: Deceased");
    expect(jane).toHaveTextContent(/Rejecting Jane Doe rejects the report too/);

    // Listed once: the standalone report stays under Reported exits, the paired one doesn't.
    const exits = screen.getByRole("list", { name: "Reported exits" });
    expect(within(exits).queryByText(/Old Member/)).not.toBeInTheDocument();
    expect(within(exits).getByRole("listitem", { name: /Rita Reported/ })).toBeInTheDocument();
    expect(screen.queryByText(/No (other )?reported exits/)).not.toBeInTheDocument();
  });

  it.each([PrivilegeLevel.Admin, PrivilegeLevel.Leader])(
    "says there are no other reported exits when the only one is nested above (%s)",
    (actingPrivilege) => {
      serve();
      renderReplacement({ pendingExitReports: [PAIRED_REPORT], actingPrivilege });

      expect(screen.getByRole("region", { name: "Leaving: Old Member" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Reported exits" })).toBeInTheDocument();
      expect(
        screen.getByText("No other reported exits for this committee."),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("No reported exits for this committee."),
      ).not.toBeInTheDocument();
    },
  );

  it("confirms the outgoing exit alone, saying the candidate stays pending as an add", async () => {
    const fetchMock = installFetchMock(async () => jsonResponse({ success: true }));
    const { onRefresh } = renderReplacement();

    await userEvent.click(
      screen.getByRole("button", { name: "Confirm removal of Old Member" }),
    );
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent(
      "Jane Doe stays pending as an ordinary add, no longer replacing Old Member.",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm removal" }));

    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/committee/exitReport/confirm",
      expect.objectContaining({ method: "POST" }),
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      membershipId: "m-old",
      exitReportedAt: REPORTED_AT,
    });
    expect(screen.getByRole("status")).toHaveTextContent("Confirmed the removal of Old Member.");
  });
});

