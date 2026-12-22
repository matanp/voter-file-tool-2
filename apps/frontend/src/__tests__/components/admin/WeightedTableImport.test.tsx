import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WeightedTableImport } from "~/app/admin/weighted-table/WeightedTableImport";
import type { WeightedTableImportResponse } from "~/lib/lted/weightedTableImport";
import { fetchJsonResponse, installFetchMock } from "../../utils/mocks";

const mockToast = jest.fn<void, unknown[]>();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

async function importWith(body: unknown, status = 200) {
  installFetchMock(async () => fetchJsonResponse(body, status));
  render(<WeightedTableImport />);
  await userEvent.upload(
    screen.getByLabelText("Weighted Table (Excel)"),
    new File(["x"], "table.xlsx"),
  );
  await userEvent.click(screen.getByRole("button", { name: "Import" }));
}

describe("WeightedTableImport", () => {
  beforeEach(() => mockToast.mockReset());

  it("lists skipped rows by reason, and says how many it left out", async () => {
    const body: WeightedTableImportResponse = {
      success: true,
      matched: 437,
      skipped: [
        { reason: "blankWeight", count: 1, rows: [{ row: 9, lted: "52019" }] },
        { reason: "unreadableLted", count: 1, rows: [{ row: 12, lted: "" }] },
        { reason: "noCommittee", count: 253, rows: [{ row: 3, lted: "4199" }] },
      ],
    };
    await importWith(body);

    expect(await screen.findByText("Imported weights for 437 committees.")).toBeInTheDocument();
    expect(screen.getByText(/Skipped 255 rows\./)).toBeInTheDocument();
    expect(screen.getByText("The weight is blank: 1")).toBeInTheDocument();
    expect(screen.getByText("52019 (row 9)")).toBeInTheDocument();
    expect(screen.getByText("Row 12")).toBeInTheDocument();
    expect(screen.getByText("4199 (row 3), and 252 more")).toBeInTheDocument();
    expect(mockToast).toHaveBeenCalledWith({ title: "Import completed", variant: "success" });
  });

  it("says so when no weight was imported", async () => {
    const body: WeightedTableImportResponse = {
      success: true,
      matched: 0,
      skipped: [{ reason: "blankWeight", count: 1, rows: [{ row: 2, lted: "17001" }] }],
    };
    await importWith(body);

    expect(await screen.findByText("No weights were imported.")).toBeInTheDocument();
    expect(screen.getByText(/Skipped 1 row\./)).toBeInTheDocument();
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenCalledWith({
      title: "No weights were imported",
      description: "Every row was skipped.",
      variant: "destructive",
    });
  });

  it("shows why a file was refused", async () => {
    await importWith({ error: 'Missing: "Weighted Vote".' }, 400);

    expect(await screen.findByText('Missing: "Weighted Vote".')).toBeInTheDocument();
  });
});
