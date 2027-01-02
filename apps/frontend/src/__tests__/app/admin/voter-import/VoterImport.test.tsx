import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VoterImport } from "~/app/admin/voter-import/VoterImport";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

const mockUpload = jest.fn();
jest.mock("~/hooks/useFileUpload", () => ({
  useFileUpload: () => ({
    file: new File(["x"], "voters.txt"),
    fileKey: null,
    isUploading: false,
    error: null,
    setFile: jest.fn(),
    upload: mockUpload,
    reset: jest.fn(),
  }),
}));

const mockMutate = jest.fn();
let mockOptions: { onSuccess: () => void; onError: (e: Error) => void };
jest.mock("~/hooks/useGenerateReport", () => ({
  useGenerateReport: (options: typeof mockOptions) => {
    mockOptions = options;
    return { mutate: mockMutate, markClicked: jest.fn(), loading: false };
  },
}));

const latest = { year: 2026, recordEntryNumber: 1 };
const year = () => screen.getByLabelText("Year");
const entry = () => screen.getByLabelText("Record Entry Number");
const type = (input: HTMLElement, value: string) =>
  fireEvent.change(input, { target: { value } });
const submit = () => {
  type(screen.getByLabelText("Import Name"), "Test import");
  fireEvent.click(screen.getByRole("button", { name: /Upload and Import/ }));
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUpload.mockResolvedValue("file-key");
  mockMutate.mockResolvedValue({ reportId: "r" });
});

describe("VoterImport", () => {
  it("opens at the entry after the latest import and shows that import", async () => {
    render(
      <VoterImport
        layouts={["monroe"]}
        latestImport={latest}
        currentYear={2026}
      />,
    );

    expect(year()).toHaveValue(2026);
    expect(entry()).toHaveValue(2);
    expect(
      screen.getByText(/^Latest import: 2026 entry 1\. If it failed/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    submit();
    await waitFor(() =>
      expect(mockMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          layout: "monroe",
          year: 2026,
          recordEntryNumber: 2,
          confirmedWarnings: [],
        }),
      ),
    );
  });

  it("names the county's only layout, and asks when there are several", () => {
    const { rerender } = render(
      <VoterImport
        layouts={["monroe"]}
        latestImport={null}
        currentYear={2026}
      />,
    );
    expect(screen.getByLabelText("File Layout")).toHaveTextContent(
      "Monroe County voter file",
    );

    rerender(
      <VoterImport
        layouts={["monroe", "onondaga"]}
        latestImport={null}
        currentYear={2026}
      />,
    );
    submit();
    expect(screen.getByText("Choose the file's layout")).toBeInTheDocument();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("opens at entry 1 when nothing was imported, or not this year", () => {
    const { rerender } = render(
      <VoterImport
        layouts={["monroe"]}
        latestImport={null}
        currentYear={2026}
      />,
    );
    expect(entry()).toHaveValue(1);

    rerender(
      <VoterImport
        layouts={["monroe"]}
        latestImport={latest}
        currentYear={2027}
      />,
    );
    expect(year()).toHaveValue(2027);
    expect(entry()).toHaveValue(1);
  });

  it("lets a field be cleared and retyped", async () => {
    render(
      <VoterImport
        layouts={["monroe"]}
        latestImport={latest}
        currentYear={2026}
      />,
    );

    await userEvent.clear(entry());
    expect(entry()).toHaveValue(null);
    await userEvent.type(entry(), "3");
    expect(entry()).toHaveValue(3);
  });

  it("stops an older version before the upload", () => {
    render(
      <VoterImport
        layouts={["monroe"]}
        latestImport={latest}
        currentYear={2026}
      />,
    );

    type(year(), "2025");
    submit();

    expect(
      screen.getByText(/2025 entry 1 is older than the latest import/),
    ).toBeInTheDocument();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it.each(["2024", "2028"])(
    "refuses the year %s before the upload",
    (value) => {
      render(
        <VoterImport
          layouts={["monroe"]}
          latestImport={null}
          currentYear={2026}
        />,
      );
      type(screen.getByLabelText("Import Name"), "Test import");
      type(year(), value);
      // Skips the browser's own min and max check, which would stop a click first.
      fireEvent.submit(year().closest("form")!);

      expect(
        screen.getByText("Year must be last year, this year or next year"),
      ).toBeInTheDocument();
      expect(mockUpload).not.toHaveBeenCalled();
    },
  );

  it("asks before importing the same entry again, and sends the confirmation", async () => {
    render(
      <VoterImport
        layouts={["monroe"]}
        latestImport={latest}
        currentYear={2026}
      />,
    );

    type(entry(), "1");
    expect(
      screen.getByText(/doesn't update voters already saved from it/),
    ).toBeInTheDocument();
    submit();
    expect(mockUpload).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole("checkbox", { name: "Import this entry again" }),
    );
    submit();
    await waitFor(() =>
      expect(mockMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          recordEntryNumber: 1,
          confirmedWarnings: ["sameEntry"],
        }),
      ),
    );
  });

  it("unticks the confirmation when the version changes", async () => {
    render(
      <VoterImport
        layouts={["monroe"]}
        latestImport={latest}
        currentYear={2026}
      />,
    );

    type(entry(), "20");
    await userEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("checkbox")).toBeChecked();

    type(entry(), "21");
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });

  it("goes back to the suggested version after a successful submit", async () => {
    render(
      <VoterImport
        layouts={["monroe"]}
        latestImport={latest}
        currentYear={2026}
      />,
    );
    type(year(), "2027");
    type(entry(), "5");
    await userEvent.click(screen.getByRole("checkbox"));

    act(() => mockOptions.onSuccess());

    expect(year()).toHaveValue(2026);
    expect(entry()).toHaveValue(2);
    expect(mockRefresh).toHaveBeenCalled();
    type(year(), "2027");
    type(entry(), "5");
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });

  it("keeps the refused version and asks to confirm it once the new latest loads", async () => {
    mockMutate.mockImplementation(() => {
      const error = new Error("2026 entry 2 was already imported.");
      mockOptions.onError(error);
      return Promise.reject(error);
    });
    const { rerender } = render(
      <VoterImport
        layouts={["monroe"]}
        latestImport={latest}
        currentYear={2026}
      />,
    );

    submit();

    expect(
      await screen.findByText("2026 entry 2 was already imported."),
    ).toBeInTheDocument();
    expect(mockRefresh).toHaveBeenCalled();

    // What the refresh brings: another import of entry 2 finished meanwhile.
    rerender(
      <VoterImport
        layouts={["monroe"]}
        latestImport={{ year: 2026, recordEntryNumber: 2 }}
        currentYear={2026}
      />,
    );
    expect(entry()).toHaveValue(2);
    expect(
      screen.getByRole("checkbox", { name: "Import this entry again" }),
    ).not.toBeChecked();
  });
});
