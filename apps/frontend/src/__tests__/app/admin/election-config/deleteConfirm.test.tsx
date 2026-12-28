import { calendarDateSchema } from "@voter-file-tool/shared-validators";
import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ElectionDates } from "~/app/admin/election-config/ElectionDates";
import { ElectionOffices } from "~/app/admin/election-config/ElectionOffices";
import { mockJsonResponse } from "../../../utils/testUtils";

const toastMock = jest.fn();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

const originalFetch = globalThis.fetch;
const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  toastMock.mockReset();
  globalThis.fetch = fetchMock;
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  jest.restoreAllMocks();
});

describe.each([
  {
    kind: "election date",
    ui: (
      <ElectionDates
        electionDates={[
          { id: 7, date: calendarDateSchema.parse("2026-11-03"), isPrimary: false },
        ]}
      />
    ),
    name: "11/3/2026",
    url: "/api/admin/electionDates/7",
    failure: "Couldn't delete the election date",
  },
  {
    kind: "office",
    ui: <ElectionOffices officeNames={[{ id: 7, officeName: "Mayor" }]} />,
    name: "Mayor",
    url: "/api/admin/officeNames/7",
    failure: "Couldn't delete the office name",
  },
])("deleting an $kind", ({ ui, name, url, failure }) => {
  const openDialog = async () => {
    const user = userEvent.setup();
    render(ui);
    await user.click(screen.getByRole("button", { name: "Delete" }));
    return { user, dialog: screen.getByRole("alertdialog") };
  };

  it("names it and sends nothing on Cancel", async () => {
    const { user, dialog } = await openDialog();
    expect(dialog).toHaveTextContent(name);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete" })).toHaveFocus();
  });

  it("deletes it once confirmed", async () => {
    fetchMock.mockResolvedValueOnce(mockJsonResponse({ id: 7 }));
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ method: "DELETE" }),
    );
    await waitFor(() =>
      expect(screen.queryByText(name)).not.toBeInTheDocument(),
    );
  });

  it("keeps it and says so when the request fails", async () => {
    fetchMock.mockResolvedValueOnce(
      mockJsonResponse({ error: "Internal server error" }, { status: 500 }),
    );
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: failure, variant: "destructive" }),
      ),
    );
    expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
  });
});
