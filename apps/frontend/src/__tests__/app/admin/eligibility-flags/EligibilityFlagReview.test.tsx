import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EligibilityFlagReview } from "~/app/admin/eligibility-flags/EligibilityFlagReview";
import type { EligibilityFlagListItem } from "~/app/admin/eligibility-flags/eligibilityFlagModel";
import { mockJsonResponse } from "../../../utils/testUtils";
import { buildFlag } from "../../../utils/eligibilityFlagFixtures";

const mockToast = jest.fn();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

describe("EligibilityFlagReview", () => {
  const originalFetch = global.fetch;
  const onReviewed = jest.fn();
  const onReviewFailed = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest
      .fn()
      .mockResolvedValue(mockJsonResponse({ status: "CONFIRMED" }));
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  const renderReview = (flag: EligibilityFlagListItem) =>
    render(
      <EligibilityFlagReview
        flag={flag}
        onReviewed={onReviewed}
        onReviewFailed={onReviewFailed}
      />,
    );

  const adFlag = (details: unknown) =>
    buildFlag({ reason: "ASSEMBLY_DISTRICT_MISMATCH", details });

  it("sends a confirmation with notes and says the seat is open", async () => {
    const user = userEvent.setup();
    renderReview(buildFlag());

    const confirm = screen.getByRole("button", { name: "Confirm removal" });
    expect(confirm).toHaveAccessibleDescription(
      "Removes Jane Doe from Rochester · LD 1 · ED 4. Seat 3 opens, and the removal is recorded as “Party change”.",
    );
    await user.type(screen.getByLabelText("Notes (optional)"), " Verified ");
    await user.click(confirm);

    await waitFor(() => expect(onReviewed).toHaveBeenCalledWith("confirm"));
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/admin/eligibility-flags/flag-1/review",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ decision: "confirm", notes: "Verified" }),
      }),
    );
    expect(mockToast).toHaveBeenCalledWith({
      title: "Jane Doe removed",
      description: "Seat 3 on Rochester · LD 1 · ED 4 is open.",
      variant: "success",
    });
  });

  it("says a dismissed member keeps their seat", async () => {
    const user = userEvent.setup();
    renderReview(buildFlag());

    const dismiss = screen.getByRole("button", { name: "Dismiss flag" });
    expect(dismiss).toHaveAccessibleDescription(
      "Jane Doe stays on the committee in seat 3. If the problem is still there at the next eligibility check, they are flagged again.",
    );
    await user.click(dismiss);

    await waitFor(() => expect(onReviewed).toHaveBeenCalledWith("dismiss"));
    expect(mockToast).toHaveBeenCalledWith({
      title: "Flag dismissed",
      description: "Jane Doe stays on Rochester · LD 1 · ED 4, seat 3.",
      variant: "success",
    });
  });

  it("doesn't promise an open seat for a member without a numbered one", () => {
    renderReview(buildFlag({ membership: { seatNumber: null } }));

    expect(
      screen.getByRole("button", { name: "Confirm removal" }),
    ).toHaveAccessibleDescription(/They have no numbered seat/);
  });

  it("reports a refused review", async () => {
    const user = userEvent.setup();
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        mockJsonResponse(
          { error: "Eligibility flag already reviewed (DISMISSED)" },
          { status: 409 },
        ),
      );
    renderReview(buildFlag());

    await user.click(screen.getByRole("button", { name: "Confirm removal" }));

    await waitFor(() => expect(onReviewFailed).toHaveBeenCalled());
    expect(onReviewed).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Couldn't review the flag",
        description: "Eligibility flag already reviewed (DISMISSED)",
      }),
    );
  });

  it("doesn't show a server error's own text", async () => {
    const user = userEvent.setup();
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        mockJsonResponse({ error: "Internal server error" }, { status: 500 }),
      );
    renderReview(buildFlag());

    await user.click(screen.getByRole("button", { name: "Dismiss flag" }));

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Couldn't review the flag",
          description: "Please try again.",
        }),
      ),
    );
  });

  it("shows who decided a reviewed flag, with their notes and no buttons", () => {
    renderReview(
      buildFlag({
        status: "DISMISSED",
        details: { reviewNotes: "Moved back" },
        reviewedAt: "2026-02-21T15:00:00.000Z",
        reviewedBy: { id: "u1", name: "Ada Admin", email: "ada@example.com" },
      }),
    );

    expect(screen.getByText(/Dismissed by Ada Admin on/)).toBeInTheDocument();
    expect(screen.getByText("Notes: Moved back")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    [{ resolution: "RESOLVED_BY_RESCAN" }, /by the eligibility check on/],
    [{ resolution: "MEMBERSHIP_ENDED" }, /because the membership ended on/],
  ])("says how an auto-resolved flag was closed: %j", (details, text) => {
    renderReview(
      buildFlag({
        status: "RESOLVED_BY_RESCAN",
        details,
        reviewedAt: "2026-02-21T15:00:00.000Z",
      }),
    );
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("explains a flag raised because the committee has no district", () => {
    renderReview(
      adFlag({ expectedAssemblyDistrict: null, voterAssemblyDistrict: "135" }),
    );

    expect(
      screen.getByText(/doesn't mean the member moved/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "LTED crosswalk" }),
    ).toHaveAttribute("href", "/admin/lted-crosswalk");
  });

  describe("reason summary", () => {
    it.each<[string, EligibilityFlagListItem, string]>([
      [
        "both ADs",
        adFlag({ expectedAssemblyDistrict: "136", voterAssemblyDistrict: "135" }),
        "Committee AD: 136 · Voter's AD: 135",
      ],
      [
        "an unknown committee AD",
        adFlag({ expectedAssemblyDistrict: null, voterAssemblyDistrict: "135" }),
        "Committee AD: unknown (no crosswalk row) · Voter's AD: 135",
      ],
      [
        "the voter record's AD when details are missing",
        adFlag(null),
        "Committee AD: not recorded · Voter's AD: 135",
      ],
      [
        "expected and actual party",
        buildFlag(),
        "Required party: DEM · Voter's party: REP",
      ],
      [
        "the voter record's party when details are malformed",
        buildFlag({ details: "garbage" }),
        "Required party: not recorded · Voter's party: REP",
      ],
      [
        "import versions",
        buildFlag({
          reason: "POSSIBLY_INACTIVE",
          details: {
            voterVersion: { year: 2025, recordEntryNumber: 3 },
            mostRecentImport: { year: 2026, recordEntryNumber: 1 },
          },
        }),
        "Voter's latest import: 2025 #3 · Most recent import: 2026 #1",
      ],
      ...(["garbage", [1, 2], { voterVersion: "2025" }] as unknown[]).map(
        (details): [string, EligibilityFlagListItem, string] => [
          `unknown versions for ${JSON.stringify(details)}`,
          buildFlag({ reason: "POSSIBLY_INACTIVE", details }),
          "Voter's latest import: unknown · Most recent import: unknown",
        ],
      ),
    ])("shows %s", (_label, flag, text) => {
      renderReview(flag);
      expect(screen.getByText(text)).toBeInTheDocument();
    });
  });
});
