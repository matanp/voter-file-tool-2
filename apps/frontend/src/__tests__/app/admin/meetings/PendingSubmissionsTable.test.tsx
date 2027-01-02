import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PendingSubmissionsTable } from "~/app/admin/meetings/PendingSubmissionsTable";
import type { MeetingSubmission } from "~/lib/validations/committee";
import {
  fetchJsonResponse,
  installFetchMock,
  type FetchJsonResponse,
} from "../../../utils/mocks";

const mockToast = jest.fn();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

const SUBMISSIONS_URL = "/api/admin/meetings/mtg-1/submissions";

function submission(
  id: string,
  firstName: string,
  overrides: Partial<MeetingSubmission> = {},
): MeetingSubmission {
  return {
    id,
    voterRecordId: `V-${id}`,
    voterRecord: {
      VRCNUM: `V-${id}`,
      firstName,
      lastName: "Sample",
      middleInitial: null,
      suffixName: null,
    },
    committeeListId: 7,
    committeeList: {
      id: 7,
      cityTown: "ROCHESTER",
      legDistrict: 17,
      electionDistrict: 3,
    },
    membershipType: null,
    submittedAt: "2026-11-18T15:00:00.000Z",
    requestNotes: null,
    eligibilityWarnings: [],
    replaces: null,
    ...overrides,
  };
}

const REPLACEMENT = submission("m-rep", "Alex", {
  replaces: { voterRecordId: "TEST000003", name: "Sam Seated" },
  requestNotes: "Agreed at the LD meeting",
  eligibilityWarnings: [
    { code: "RECENT_RESIGNATION", message: "Resigned recently" },
  ],
});
const PLAIN_ADD = submission("m-add", "Jordan");

/** Serves `lists` in order, one per load (the last one repeats), and `decide` for a batch. */
function serve(
  lists: (MeetingSubmission[] | "fail")[],
  decide: () => FetchJsonResponse | Promise<FetchJsonResponse> = () =>
    fetchJsonResponse({ results: [] }),
) {
  let loads = 0;
  return installFetchMock((_input, init) => {
    if (init?.method === "POST") return Promise.resolve(decide());
    const list = lists[Math.min(loads++, lists.length - 1)];
    return Promise.resolve(
      list === "fail" || list === undefined
        ? fetchJsonResponse({ error: "Internal server error" }, 500)
        : fetchJsonResponse({ submissions: list }),
    );
  });
}

const loadCount = (fetchMock: ReturnType<typeof serve>) =>
  fetchMock.mock.calls.filter(([url]) => url === SUBMISSIONS_URL).length;

const renderTable = () =>
  render(<PendingSubmissionsTable meetingId="mtg-1" />);

async function openDialog(action: "Confirm" | "Reject", names: string[]) {
  const user = userEvent.setup();
  for (const name of names) {
    await user.click(
      await screen.findByRole("checkbox", { name: `Select ${name}` }),
    );
  }
  await user.click(
    screen.getByRole("button", { name: new RegExp(`^${action} selected`) }),
  );
  return { user, dialog: await screen.findByRole("dialog") };
}

beforeEach(() => mockToast.mockReset());

describe("PendingSubmissionsTable", () => {
  it("shows the replaced member, notes and warnings in the candidate's row only", async () => {
    serve([[REPLACEMENT, PLAIN_ADD]]);
    renderTable();

    const row = await screen.findByRole("row", { name: /Alex Sample/ });
    expect(
      within(row).getByText("Replaces Sam Seated (member ID TEST000003)"),
    ).toBeInTheDocument();
    expect(
      within(row).getByText("Notes: Agreed at the LD meeting"),
    ).toBeInTheDocument();
    expect(within(row).getByText("Resigned recently")).toBeInTheDocument();

    const plain = screen.getByRole("row", { name: /Jordan Sample/ });
    expect(
      within(plain).queryByText(/Replaces|Notes:/),
    ).not.toBeInTheDocument();
    expect(within(plain).queryByRole("note")).not.toBeInTheDocument();
  });

  it.each([
    ["Confirm", /ends the replaced member's membership/],
    ["Reject", /rejects the replaced member's exit report/],
  ] as const)(
    "%s dialog lists only the selected replacements and what happens to them",
    async (action, effect) => {
      serve([[REPLACEMENT, PLAIN_ADD]]);
      renderTable();

      const { dialog } = await openDialog(action, [
        "Alex Sample",
        "Jordan Sample",
      ]);
      expect(dialog).toHaveAccessibleDescription(effect);
      expect(dialog).toHaveAccessibleDescription(
        /Alex Sample replaces Sam Seated/,
      );
      const items = within(dialog).getAllByRole("listitem");
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent(
        "Alex Sample replaces Sam Seated (member ID TEST000003)",
      );
    },
  );

  it("says nothing about replacements when none is selected, and Cancel returns focus", async () => {
    serve([[REPLACEMENT, PLAIN_ADD]]);
    renderTable();

    const { user, dialog } = await openDialog("Confirm", ["Jordan Sample"]);
    expect(within(dialog).queryByRole("list")).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Confirm selected (1)" }),
      ).toHaveFocus(),
    );
  });

  it("shows an error with Retry, not an empty list, when the load fails", async () => {
    serve(["fail", []]);
    renderTable();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load submissions",
    );
    expect(
      screen.queryByText(/No pending submissions/),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByText("No pending submissions for the active term."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("announces a retry that fails again with a fresh alert", async () => {
    serve(["fail", "fail", []]);
    renderTable();

    const firstAlert = await screen.findByRole("alert");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(
      screen.getByRole("region", { name: "Pending submissions" }),
    ).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("alert")).not.toBe(firstAlert));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't load submissions",
    );
  });

  it("reports a mixed batch in one toast and says a full committee rejected the candidate", async () => {
    const fetchMock = serve([[REPLACEMENT, PLAIN_ADD], []], () =>
      fetchJsonResponse({
        results: [
          { membershipId: "m-rep", decision: "confirm", success: true },
          {
            membershipId: "m-add",
            decision: "confirm",
            success: false,
            error: "Committee is at capacity",
            autoRejected: true,
          },
        ],
      }),
    );
    renderTable();

    const { user, dialog } = await openDialog("Confirm", [
      "Alex Sample",
      "Jordan Sample",
    ]);
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    expect(
      await screen.findByText("No pending submissions for the active term."),
    ).toBeInTheDocument();
    expect(loadCount(fetchMock)).toBe(2);
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "1 decision(s) processed, 1 failed",
        description:
          "Jordan Sample (ROCHESTER · ED 3 · Leg 17): Committee is at capacity, so the request was rejected.",
      }),
    );
  });

  it("says the replaced member's exit report stays pending when a full committee rejects a replacement", async () => {
    serve([[REPLACEMENT], []], () =>
      fetchJsonResponse({
        results: [
          {
            membershipId: "m-rep",
            decision: "confirm",
            success: false,
            error: "Committee is at capacity",
            autoRejected: true,
          },
        ],
      }),
    );
    renderTable();

    const { user, dialog } = await openDialog("Confirm", ["Alex Sample"]);
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "1 decision(s) failed",
          description:
            "Alex Sample (ROCHESTER · ED 3 · Leg 17): Committee is at capacity, so the request was rejected. Sam Seated's exit report is still pending.",
        }),
      ),
    );
  });

  it("names a failure that left the request pending, and keeps its row", async () => {
    serve([[REPLACEMENT, PLAIN_ADD]], () =>
      fetchJsonResponse({
        results: [
          {
            membershipId: "m-add",
            decision: "confirm",
            success: false,
            error: "Member is already in another committee",
          },
        ],
      }),
    );
    renderTable();

    const { user, dialog } = await openDialog("Confirm", ["Jordan Sample"]);
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          description:
            "Jordan Sample (ROCHESTER · ED 3 · Leg 17): Member is already in another committee.",
        }),
      ),
    );
    expect(
      screen.getByRole("row", { name: /Jordan Sample/ }),
    ).toBeInTheDocument();
  });

  it("lists at most five failures in the toast", async () => {
    const rows = ["A", "B", "C", "D", "E", "F", "G"].map((n) =>
      submission(`m-${n}`, `Pat${n}`),
    );
    serve([rows], () =>
      fetchJsonResponse({
        results: rows.map((r) => ({
          membershipId: r.id,
          decision: "confirm",
          success: false,
          error: "Member is already in another committee",
        })),
      }),
    );
    renderTable();

    const { user, dialog } = await openDialog(
      "Confirm",
      rows.map((r) => `${r.voterRecord.firstName} Sample`),
    );
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(mockToast).toHaveBeenCalledTimes(1));
    const { title, description } = (
      mockToast.mock.calls as unknown[][]
    )[0]![0] as {
      title: string;
      description: string;
    };
    expect(title).toBe("7 decision(s) failed");
    expect(description).toContain("PatE Sample");
    expect(description).not.toContain("PatF Sample");
    expect(description).toMatch(
      /And 2 more; the list shows which requests are still pending\.$/,
    );
  });

  it("tells apart two rows for the same voter", async () => {
    const otherDistrict = submission("m-add-2", "Jordan", {
      voterRecordId: PLAIN_ADD.voterRecordId,
      committeeList: { ...PLAIN_ADD.committeeList, id: 8, electionDistrict: 8 },
    });
    serve([[REPLACEMENT, PLAIN_ADD, otherDistrict]]);
    renderTable();

    expect(
      await screen.findByRole("checkbox", {
        name: "Select Jordan Sample (ROCHESTER · ED 3 · Leg 17)",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", {
        name: "Rejection note for Jordan Sample (ROCHESTER · ED 8 · Leg 17)",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Select Alex Sample" }),
    ).toBeInTheDocument();
  });

  it("keeps the dialog open, with Cancel disabled, while the batch is sending", async () => {
    let finish: (r: FetchJsonResponse) => void = () => undefined;
    serve(
      [[PLAIN_ADD], []],
      () =>
        new Promise<FetchJsonResponse>((resolve) => {
          finish = resolve;
        }),
    );
    renderTable();

    const { user, dialog } = await openDialog("Confirm", ["Jordan Sample"]);
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    expect(
      await within(dialog).findByRole("button", { name: "Processing..." }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    expect(
      within(dialog).queryByRole("button", { name: "Close" }),
    ).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    finish(
      fetchJsonResponse({
        results: [
          { membershipId: "m-add", decision: "confirm", success: true },
        ],
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("sends the chosen decision with its rejection note", async () => {
    const fetchMock = serve([[REPLACEMENT, PLAIN_ADD], [REPLACEMENT]]);
    renderTable();
    await userEvent.type(
      await screen.findByRole("textbox", {
        name: "Rejection note for Jordan Sample",
      }),
      "Moved away",
    );

    const { user, dialog } = await openDialog("Reject", ["Jordan Sample"]);
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));

    await waitFor(() => expect(loadCount(fetchMock)).toBe(2));
    const post = fetchMock.mock.calls.find(
      ([, init]) => init?.method === "POST",
    );
    expect(post?.[0]).toBe("/api/admin/meetings/mtg-1/decisions");
    expect(post?.[1]?.body).toBe(
      JSON.stringify({
        decisions: [
          {
            membershipId: "m-add",
            decision: "reject",
            rejectionNote: "Moved away",
          },
        ],
      }),
    );
    // The button that opened the dialog is disabled now.
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Pending submissions" }),
      ).toHaveFocus(),
    );
  });

  it("says a timed-out batch may have gone through, and clears the selection", async () => {
    serve([[PLAIN_ADD]], () => {
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    });
    renderTable();

    const { user, dialog } = await openDialog("Confirm", ["Jordan Sample"]);
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    expect(
      await screen.findByRole("button", { name: "Confirm selected (0)" }),
    ).toBeDisabled();
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: expect.stringContaining("may have gone through") as string,
      }),
    );
  });

  it("reloads and drops stale selections when the whole batch errors", async () => {
    const fetchMock = serve([[REPLACEMENT, PLAIN_ADD], [PLAIN_ADD]], () =>
      fetchJsonResponse({ error: "Internal server error" }, 500),
    );
    renderTable();

    const { user, dialog } = await openDialog("Reject", [
      "Alex Sample",
      "Jordan Sample",
    ]);
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));

    expect(
      await screen.findByRole("button", { name: "Reject selected (1)" }),
    ).toBeEnabled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(loadCount(fetchMock)).toBe(2);
    // The dialog has no trigger, so without onCloseAutoFocus focus is lost.
    expect(
      screen.getByRole("region", { name: "Pending submissions" }),
    ).toHaveFocus();
  });

  it("shows the error, not the old list, when the reload after a batch fails", async () => {
    serve([[PLAIN_ADD], "fail"], () =>
      fetchJsonResponse({
        results: [
          { membershipId: "m-add", decision: "confirm", success: true },
        ],
      }),
    );
    renderTable();

    const { user, dialog } = await openDialog("Confirm", ["Jordan Sample"]);
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load submissions",
    );
    expect(
      screen.queryByRole("row", { name: /Jordan Sample/ }),
    ).not.toBeInTheDocument();
  });
});

it("names a committee without a district by its town and ED", async () => {
  serve([
    [
      PLAIN_ADD,
      submission("m-none", "Casey", {
        committeeList: {
          id: 8,
          cityTown: "WHEATLAND",
          legDistrict: -1,
          electionDistrict: 3,
        },
      }),
    ],
  ]);
  renderTable();
  const row = await screen.findByRole("row", { name: /Casey Sample/ });
  expect(within(row).getByText("WHEATLAND · ED 3")).toBeInTheDocument();
  expect(screen.getByText("ROCHESTER · ED 3 · Leg 17")).toBeInTheDocument();
});
