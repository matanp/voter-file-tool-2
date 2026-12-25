import React from "react";
import { render, screen, within } from "@testing-library/react";
import { AdminHome, MissingCommitteesCard } from "~/app/admin/AdminHome";
import type { AdminHome as AdminHomeData } from "~/app/admin/loadAdminHome";
import { adminSidebarConfig } from "~/config/adminNav";
import { API_MUTATION_EVENT } from "~/hooks/useApiMutation";
import { countMissingCommittees } from "~/lib/committees/countMissingCommittees";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  usePathname: () => "/admin",
  useRouter: () => ({ refresh: mockRefresh }),
}));
jest.mock("~/lib/committees/countMissingCommittees", () => ({
  countMissingCommittees: jest.fn(),
}));
const mockMissing = jest.mocked(countMissingCommittees);

const HOME: AdminHomeData = {
  term: { id: "term-1", label: "2026–2028" },
  status: {
    counts: { pendingReview: 2, eligibilityFlags: 1312, discrepancies: 0 },
    lastImported: { voterImport: "2026-10-25T16:00:00.000Z" },
  },
  invites: { open: 1, expired: 2 },
  recentAudit: [
    {
      id: "a1",
      summary: "Term activated: 2026–2028",
      who: "Avery Example",
      timestamp: new Date("2026-11-02T20:00:00Z"),
      href: "/admin/audit?action=TERM_UPDATED",
    },
  ],
};

function region(name: string) {
  return screen.getByRole("region", { name });
}

/** The home without its async card, which only a server render can show. */
let renderedAt = 0;

function renderHome(home: AdminHomeData, at = ++renderedAt) {
  return render(<AdminHome home={home} renderedAt={at} />);
}

describe("AdminHome", () => {
  beforeEach(() => {
    mockRefresh.mockClear();
    mockMissing.mockReset();
    mockMissing.mockReturnValue(new Promise(() => undefined));
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it("shows the term and import dates in the header", () => {
    renderHome({ ...HOME, term: null });
    expect(screen.getByRole("banner")).toHaveTextContent(
      "No active term: start one · Voter file imported Oct 25, 2026 · LTED crosswalk: no import recorded",
    );
  });

  it("links each count to its queue, and invites to the invites list", () => {
    renderHome({ ...HOME, term: null });
    const cards = within(region("Needs attention"));
    expect(
      cards.getByRole("link", { name: "Pending review 2 open" }),
    ).toHaveAttribute("href", "/committees/requests");
    expect(
      cards.getByRole("link", { name: "Eligibility Flags 1,312 open" }),
    ).toHaveClass("bg-warning-bg");
    expect(
      cards.getByRole("link", { name: "Discrepancies 0 All clear" }),
    ).not.toHaveClass("bg-warning-bg");
    expect(
      cards.getByRole("link", { name: "Unused invites 3 1 waiting, 2 expired" }),
    ).toHaveAttribute("href", "/admin/users?tab=invites");
    // Committees belong to a term, so there are none to be missing.
    expect(
      cards.queryByRole("link", { name: /Missing committees/ }),
    ).not.toBeInTheDocument();
  });

  it("lists recent changes and links to every Admin section", () => {
    renderHome({ ...HOME, term: null });
    expect(
      within(region("Recent activity")).getByRole("link", {
        name: /Term activated: 2026–2028 Avery Example/,
      }),
    ).toHaveAttribute("href", "/admin/audit?action=TERM_UPDATED");
    const hrefs = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    for (const item of adminSidebarConfig) expect(hrefs).toContain(item.href);
  });

  it("refreshes a copy that Back restores, once, and not a fresh page", () => {
    const home = { ...HOME, term: null };
    renderHome(home, 1001).unmount();
    renderHome(home, 1002).unmount();
    expect(mockRefresh).not.toHaveBeenCalled();

    const { rerender } = renderHome(home, 1002);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    rerender(<AdminHome home={home} renderedAt={1003} />);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes when a change finishes while the page is open", () => {
    const { unmount } = renderHome({ ...HOME, term: null });
    window.dispatchEvent(new Event(API_MUTATION_EVENT));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    unmount();
    window.dispatchEvent(new Event(API_MUTATION_EVENT));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    [0, "Missing committees 0 Every district has one"],
    [7, "Missing committees 7 to create"],
  ])("shows %d missing committees", async (count, name) => {
    mockMissing.mockResolvedValue(count);
    render(await MissingCommitteesCard({ termId: "term-1" }));
    expect(screen.getByRole("link", { name })).toHaveAttribute(
      "href",
      "/admin/terms",
    );
  });

  it("keeps the page up when the missing-committees count fails", async () => {
    mockMissing.mockRejectedValue(new Error("timeout"));
    render(await MissingCommitteesCard({ termId: "term-1" }));
    expect(
      screen.getByRole("link", { name: "Missing committees – Couldn't check" }),
    ).toBeInTheDocument();
  });
});
