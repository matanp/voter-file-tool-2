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
  decide: () => FetchJsonResponse = () => fetchJsonResponse({ results: [] }),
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
  render(<PendingSubmissionsTable meetingId="mtg-1" activeTermId="term-1" />);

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
    expect(within(plain).queryByText(/Replaces|Notes:/)).not.toBeInTheDocument();
    expect(within(plain).queryByRole("alert")).not.toBeInTheDocument();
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
      expect(within(dialog).getByText(effect)).toBeInTheDocument();
      const items = within(dialog).getAllByRole("listitem");
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent(
        "Alex Sample replaces Sam Seated (member ID TEST000003)",
      );
    },
  );

  it("says nothing about replacements when none is selected", async () => {
    serve([[REPLACEMENT, PLAIN_ADD]]);
    renderTable();

    const { dialog } = await openDialog("Confirm", ["Jordan Sample"]);
    expect(within(dialog).queryByRole("list")).not.toBeInTheDocument();
  });

  it("shows an error with Retry, not an empty list, when the load fails", async () => {
    serve(["fail", []]);
    renderTable();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load submissions",
    );
    expect(screen.queryByText(/No pending submissions/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByText("No pending submissions for the active term."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("names the member in a failure and reloads, so a rejected candidate goes away", async () => {
    const fetchMock = serve([[REPLACEMENT, PLAIN_ADD], [REPLACEMENT]], () =>
      fetchJsonResponse({
        results: [
          {
            membershipId: "m-add",
            decision: "confirm",
            success: false,
            error: "Committee is at capacity",
          },
        ],
      }),
    );
    renderTable();

    const { user, dialog } = await openDialog("Confirm", ["Jordan Sample"]);
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("row", { name: /Jordan Sample/ }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("row", { name: /Alex Sample/ })).toBeInTheDocument();
    expect(loadCount(fetchMock)).toBe(2);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "Jordan Sample: Committee is at capacity",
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
  });

  it("shows the error, not the old list, when the reload after a batch fails", async () => {
    serve([[PLAIN_ADD], "fail"], () =>
      fetchJsonResponse({
        results: [{ membershipId: "m-add", decision: "confirm", success: true }],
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
