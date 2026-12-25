/**
 * Admin requests page rows: a submission (RequestRow) and an Exit Report
 * (PendingExitReportItem with layout="row") share one compact row. Decisions
 * through the Exit Report row are covered by ExitReportList.test.tsx.
 */
import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { MembershipRequestWithDetails } from "~/app/committees/requests/page";
import { RequestRow } from "~/app/committees/requests/RequestRow";
import { REQUESTS_HEADING_ID } from "~/app/committees/requests/requestsHeading";
import { PendingExitReportItem } from "~/app/committees/workspace/tabs/pending/PendingExitReportItem";
import type { PendingExitReport } from "~/lib/validations/committee";
import { fetchJsonResponse, installFetchMock } from "../../utils/mocks";

const mockRefresh = jest.fn();
const mockToast = jest.fn();
// Where focus was when the toast was raised, so the tests can check the order
// accessibility/02 depends on: focus moves first, then the toast.
const mockFocusAtToast: { el: Element | null } = { el: null };
jest.mock("~/components/ui/use-toast", () => ({
  toast: (...args: unknown[]): unknown => {
    mockFocusAtToast.el = document.activeElement;
    return mockToast(...args);
  },
}));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

const REQUEST = {
  id: "m-sub",
  committeeListId: 7,
  voterRecord: { firstName: "Alex", middleInitial: null, lastName: "Sample", suffixName: null },
  submissionMetadata: null,
  seatNumber: null,
  submittedAt: new Date("2026-11-18T15:00:00.000Z"),
  replaces: null,
} satisfies MembershipRequestWithDetails;

const REPORT: PendingExitReport = {
  letter: null,
  replacement: null,
  membershipId: "m-rep",
  voterRecordId: "TEST000002",
  firstName: "Jordan",
  middleInitial: null,
  lastName: "Example",
  suffixName: null,
  seatNumber: 3,
  kind: "REMOVAL",
  reportedAt: "2026-11-14T15:04:05.678Z",
  isOwnReport: false,
  complete: true,
  reportedBy: { id: "u-1", name: "Pat Leader" },
  removalReason: null,
  removalNotes: "Moved out of the district",
  resignationDateReceived: null,
  resignationMethod: null,
};

function renderInList(row: React.ReactElement) {
  return render(<ul>{row}</ul>);
}

beforeEach(() => {
  mockRefresh.mockReset();
  mockToast.mockReset();
});

describe("RequestRow", () => {
  it("shows the candidate, kind and date without filler when there are no notes", () => {
    renderInList(<RequestRow request={REQUEST} />);

    const row = screen.getByRole("listitem", { name: "Alex Sample" });
    expect(within(row).getByText("Submission")).toBeInTheDocument();
    expect(within(row).getByText(/^Submitted /)).toBeInTheDocument();
    expect(within(row).queryByText(/Seat/)).not.toBeInTheDocument();
    expect(within(row).queryByText(/No notes/)).not.toBeInTheDocument();
    expect(
      within(row).getByRole("link", { name: "Confirm in Meetings" }),
    ).toHaveAttribute("href", "/admin/meetings");
  });

  it("shows notes, the replacement target and eligibility warnings", () => {
    renderInList(
      <RequestRow
        request={{
          ...REQUEST,
          seatNumber: 2,
          replaces: { voterRecordId: "TEST000003", name: "Sam Seated" },
          submissionMetadata: {
            requestNotes: "Recommended by the district leader",
            eligibilityWarnings: [
              { code: "PARTY_MISMATCH", message: "Party does not match" },
            ],
          },
        }}
      />,
    );

    const row = screen.getByRole("listitem", { name: "Alex Sample · Seat 2" });
    expect(
      within(row).getByText("Recommended by the district leader"),
    ).toBeInTheDocument();
    expect(
      within(row).getByText(/Replaces Sam Seated \(member ID TEST000003\)/),
    ).toBeInTheDocument();
    const warnings = within(row).getByRole("note");
    expect(warnings).toHaveTextContent("Eligibility warnings");
    expect(warnings).toHaveTextContent("Party does not match");
  });

  it("falls back to the warning code when a warning has no message", () => {
    renderInList(
      <RequestRow
        request={{
          ...REQUEST,
          submissionMetadata: {
            eligibilityWarnings: [{ code: "PARTY_MISMATCH" }],
          },
        }}
      />,
    );

    expect(screen.getByRole("note")).toHaveTextContent("PARTY_MISMATCH");
    expect(screen.getByRole("note")).not.toHaveTextContent("[object Object]");
  });

  it("rejects through handleRequest and refreshes the page", async () => {
    const fetchMock = installFetchMock(async () =>
      fetchJsonResponse({ success: true, message: "Request rejected" }),
    );
    render(
      <>
        <h1 id={REQUESTS_HEADING_ID} tabIndex={-1}>
          Pending requests
        </h1>
        <ul>
          <RequestRow request={REQUEST} />
        </ul>
      </>,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Reject Alex Sample" }),
    );

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/committee/handleRequest",
      expect.objectContaining({ method: "POST" }),
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      membershipId: "m-sub",
      acceptOrReject: "reject",
    });
    expect(
      screen.getByRole("heading", { name: "Pending requests" }),
    ).toHaveFocus();
    // The toast follows the focus move, so it isn't cut off (accessibility/02).
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith({
        variant: "success",
        title: "Submission rejected",
        description: "Request rejected",
      }),
    );
    expect(mockFocusAtToast.el).toBe(
      screen.getByRole("heading", { name: "Pending requests" }),
    );
  });
});

describe("PendingExitReportItem layout='row'", () => {
  it("renders the compact row with the seat, kind chip, Admin context and controls", () => {
    renderInList(
      <PendingExitReportItem
        report={REPORT}
        canDecide
        layout="row"
        onDecided={jest.fn()}
      />,
    );

    const row = screen.getByRole("listitem", {
      name: "Jordan Example · Seat 3",
    });
    expect(row).not.toHaveClass("rounded-md");
    expect(within(row).getByText("Removal")).toBeInTheDocument();
    expect(
      within(row).getByText(/^Reported .* by Pat Leader$/),
    ).toBeInTheDocument();
    expect(
      within(row).getByText("Moved out of the district"),
    ).toBeInTheDocument();
    expect(
      within(row).getByRole("button", {
        name: "Confirm removal of Jordan Example",
      }),
    ).toBeInTheDocument();
    expect(
      within(row).getByRole("button", {
        name: "Reject removal report for Jordan Example",
      }),
    ).toBeInTheDocument();
  });

  it("renders no details block when there is nothing under the summary", () => {
    renderInList(
      <PendingExitReportItem
        report={{ ...REPORT, removalNotes: null }}
        canDecide
        layout="row"
        onDecided={jest.fn()}
      />,
    );

    const row = screen.getByRole("listitem", {
      name: "Jordan Example · Seat 3",
    });
    // Only the summary line; no empty details wrapper adding padding.
    expect(row.children).toHaveLength(1);
  });

  it("hides the controls without canDecide", () => {
    renderInList(
      <PendingExitReportItem
        report={REPORT}
        canDecide={false}
        layout="row"
        onDecided={jest.fn()}
      />,
    );

    const row = screen.getByRole("listitem", {
      name: "Jordan Example · Seat 3",
    });
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    expect(
      within(row).queryByText("Moved out of the district"),
    ).not.toBeInTheDocument();
  });
});
