import { calendarDateSchema } from "@voter-file-tool/shared-validators";
import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CommitteeTermResponse } from "~/lib/committeeTerm";
import { TermsManagement } from "~/app/admin/terms/TermsManagement";
import { mockJsonResponse } from "../../../utils/testUtils";

const toastMock = jest.fn();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));
jest.mock("~/app/admin/terms/MissingCommittees", () => ({
  MissingCommittees: () => null,
}));

const term = (label: string, isActive: boolean): CommitteeTermResponse => ({
  id: `id-${label}`,
  label,
  isActive,
  startDate: calendarDateSchema.parse("2026-01-01"),
  endDate: calendarDateSchema.parse("2028-01-01"),
  createdAt: "2026-01-01T00:00:00.000Z",
  boundaryFile: null,
});

const originalFetch = globalThis.fetch;
const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  toastMock.mockReset();
  globalThis.fetch = fetchMock;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const openDialog = async (terms: CommitteeTermResponse[]) => {
  const user = userEvent.setup();
  render(<TermsManagement initialTerms={terms} />);
  await user.click(screen.getByRole("button", { name: "Set Active" }));
  return { user, dialog: screen.getByRole("alertdialog") };
};

const twoTerms = [term("2024–2026", true), term("2026–2028", false)];

it("names both terms and sends nothing on Cancel", async () => {
  const { user, dialog } = await openDialog(twoTerms);

  expect(dialog).toHaveTextContent(
    "This switches everyone from 2024–2026 to 2026–2028.",
  );
  expect(fetchMock).not.toHaveBeenCalled();

  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Set Active" })).toHaveFocus();
});

it("says so when no term is active yet", async () => {
  const { dialog } = await openDialog([term("2026–2028", false)]);
  expect(dialog).toHaveTextContent("No term is active now.");
});

it("switches the term once confirmed", async () => {
  fetchMock
    .mockResolvedValueOnce(mockJsonResponse({ success: true }))
    .mockResolvedValueOnce(
      mockJsonResponse([term("2024–2026", false), term("2026–2028", true)]),
    );
  const { user, dialog } = await openDialog(twoTerms);
  await user.click(within(dialog).getByRole("button", { name: "Set Active" }));

  expect(fetchMock).toHaveBeenNthCalledWith(
    1,
    "/api/admin/terms/id-2026–2028",
    expect.objectContaining({ method: "PATCH" }),
  );
  await waitFor(() =>
    expect(screen.getByText("Active").closest("li")).toHaveTextContent(
      "2026–2028",
    ),
  );
});

it("keeps the active term and says so when the request fails", async () => {
  fetchMock.mockResolvedValueOnce(
    mockJsonResponse({ error: "Term not found" }, { status: 404 }),
  );
  const { user, dialog } = await openDialog(twoTerms);
  await user.click(within(dialog).getByRole("button", { name: "Set Active" }));

  await waitFor(() =>
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Couldn't set the active term",
        variant: "destructive",
      }),
    ),
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Active").closest("li")).toHaveTextContent(
    "2024–2026",
  );
});
