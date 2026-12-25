import { act, render, renderHook, screen } from "@testing-library/react";
import { AdminSidebar } from "~/app/admin/AdminSidebar";
import type { AdminNavStatus } from "~/config/adminNav";
import { useApiMutation } from "~/hooks/useApiMutation";
import { mockJsonResponse } from "~/__tests__/utils/testUtils";

const mockPrefetch = jest.fn();
let mockPathname = "/admin/audit";

jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ prefetch: mockPrefetch }),
}));

const mockFetch = jest.fn();

function replyWith(status: AdminNavStatus) {
  mockFetch.mockResolvedValueOnce(mockJsonResponse(status));
}

const STATUS: AdminNavStatus = {
  counts: { pendingReview: 4, eligibilityFlags: 0 },
  lastImported: { voterImport: "2026-10-25T16:00:00.000Z" },
};

describe("AdminSidebar", () => {
  const realFetch = global.fetch;
  beforeEach(() => {
    mockPathname = "/admin/audit";
    mockPrefetch.mockClear();
    mockFetch.mockReset();
    // Pending until a test calls replyWith.
    mockFetch.mockImplementation(() => new Promise(() => undefined));
    global.fetch = mockFetch;
  });
  afterEach(() => {
    global.fetch = realFetch;
  });

  it("prefetches only /admin routes, and not City Spellings, which counts the whole voter file", () => {
    render(<AdminSidebar />);

    expect(mockPrefetch).toHaveBeenCalledWith("/admin/discrepancies");
    expect(mockPrefetch).not.toHaveBeenCalledWith("/committees/requests");
    expect(
      screen.getByRole("link", { name: "City Spellings" }),
    ).toBeInTheDocument();
    expect(mockPrefetch).not.toHaveBeenCalledWith("/admin/city-spellings");
  });

  it("shows amber pills for open items, grey for none, and import dates", async () => {
    replyWith(STATUS);
    render(<AdminSidebar />);

    const pending = await screen.findByRole("link", {
      name: "Pending review 4 open",
    });
    expect(pending).toHaveAttribute("href", "/committees/requests");
    expect(screen.getByText("4").parentElement).toHaveClass("bg-warning-bg");
    expect(
      screen.getByRole("link", { name: "Eligibility Flags 0 open" }),
    ).toBeInTheDocument();
    expect(screen.getByText("0").parentElement).toHaveClass("bg-muted");
    expect(
      screen.getByRole("link", {
        name: "Voter Import last imported Oct 25, 2026",
      }),
    ).toBeInTheDocument();
    // A count or date the server didn't send leaves the bare label.
    expect(
      screen.getByRole("link", { name: "Discrepancies" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "LTED Crosswalk" }),
    ).toBeInTheDocument();
  });

  it("shows bare labels while the counts load and when they fail", async () => {
    let fail: (error: Error) => void = () => undefined;
    mockFetch.mockImplementationOnce(
      () => new Promise((_, reject) => (fail = reject)),
    );
    render(<AdminSidebar />);
    expect(
      screen.getByRole("link", { name: "Pending review" }),
    ).toBeInTheDocument();

    await act(async () => {
      fail(new Error("offline"));
      await Promise.resolve();
    });
    expect(
      screen.getByRole("link", { name: "Pending review" }),
    ).toBeInTheDocument();
  });

  it("reloads the counts when the page changes", async () => {
    replyWith(STATUS);
    const { rerender } = render(<AdminSidebar />);
    await screen.findByRole("link", { name: "Pending review 4 open" });
    rerender(<AdminSidebar />);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    replyWith({ counts: { pendingReview: 3 }, lastImported: {} });
    mockPathname = "/admin/users";
    rerender(<AdminSidebar />);

    expect(
      await screen.findByRole("link", { name: "Pending review 3 open" }),
    ).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("reloads the counts after a change made on the same page", async () => {
    replyWith(STATUS);
    render(<AdminSidebar />);
    await screen.findByRole("link", { name: "Pending review 4 open" });

    mockFetch.mockResolvedValueOnce(mockJsonResponse({ success: true }));
    replyWith({ counts: { pendingReview: 3 }, lastImported: {} });
    const { result } = renderHook(() => useApiMutation("/api/decide"));
    await act(() => result.current.mutate());

    expect(
      await screen.findByRole("link", { name: "Pending review 3 open" }),
    ).toBeInTheDocument();
  });

  it.each([
    ["/admin", "Admin home"],
    ["/admin/audit", "Audit Trail"],
  ])("marks one link current on %s, with a tint and not solid green", (path, name) => {
    mockPathname = path;
    render(<AdminSidebar />);

    const current = screen
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");
    expect(current).toEqual([screen.getByRole("link", { name })]);
    expect(current[0]).toHaveClass("border-primary", "bg-primary/10");
    expect(current[0]).not.toHaveClass("bg-primary");
  });
});
