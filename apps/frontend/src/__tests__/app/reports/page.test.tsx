/** The /reports page's wiring: what it loads, and what it tells ReportsHub. */
import { render } from "@testing-library/react";
import { PrivilegeLevel } from "@prisma/client";
import ReportsPage from "~/app/reports/page";
import { ReportsHub } from "~/components/reports/ReportsHub";
import { getAuthenticatedPageAccess } from "~/lib/getAdminPageAccess";
import { loadReportsHub, type ReportsHubData } from "~/lib/reportsHub";

jest.mock("~/lib/getAdminPageAccess", () => ({
  getAuthenticatedPageAccess: jest.fn(),
}));
jest.mock("~/lib/reportsHub", () => ({ loadReportsHub: jest.fn() }));
jest.mock("~/components/reports/ReportsHub", () => ({
  ReportsHub: jest.fn(() => null),
}));
// next-auth/react (via the sign-in button) is ESM-only and not transformed under jest.
jest.mock("~/components/ui/PageSignInRequired", () => ({
  __esModule: true,
  default: () => null,
}));

describe("ReportsPage", () => {
  it("passes the hub the query asked for, not the page the server fell back to", async () => {
    jest.mocked(getAuthenticatedPageAccess).mockResolvedValue({
      ok: true,
      userId: "user-1",
      privilegeLevel: PrivilegeLevel.Leader,
    });
    const initial: ReportsHubData = {
      filter: "mine",
      pinned: [],
      reports: [],
      page: 3,
      pageSize: 25,
      totalPages: 3,
      reportCount: 51,
      jobsSignature: "|0",
      runningIds: [],
      counts: { total: 51, running: 0, failed: 0 },
    };
    jest.mocked(loadReportsHub).mockResolvedValue(initial);

    render(
      await ReportsPage({
        searchParams: Promise.resolve({ filter: "mine", page: "99" }),
      }),
    );

    const requested = { filter: "mine", page: 99 };
    expect(loadReportsHub).toHaveBeenCalledWith("user-1", requested);
    expect(jest.mocked(ReportsHub).mock.lastCall?.[0]).toEqual({
      initial,
      requested,
    });
  });
});
