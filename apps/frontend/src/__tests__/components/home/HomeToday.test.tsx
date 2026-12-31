/**
 * Signed-in home rendering (ui-makeover/10): a Leader sees their own
 * committees; an Admin sees "Needs attention" and no committee list.
 */
import React from "react";
import { render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { JobStatus, PrivilegeLevel } from "@prisma/client";
import { HomeToday, jurisdictionLabel } from "~/components/home/HomeToday";
import type { HomeSummary } from "~/components/home/loadHomeSummary";
import { GlobalContext } from "~/components/providers/GlobalContext";
import type { EdRollup } from "~/lib/validations/committee";

jest.mock("~/components/providers/GlobalContext", () => ({
  GlobalContext: React.createContext({
    actingPrivilege: "ReadAccess",
    setActingPrivilege: () => undefined,
  }),
}));

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

function rollup(overrides: Partial<EdRollup>): EdRollup {
  return {
    committeeListId: 1,
    cityTown: "ROCHESTER",
    legDistrict: 17,
    electionDistrict: 1,
    filled: 4,
    totalSeats: 4,
    unassignedCount: 0,
    pendingCount: 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
    ...overrides,
  };
}

const SUMMARY = {
  totalSeats: 8,
  filled: 5,
  vacant: 3,
  edCount: 2,
  unassignedCount: 0,
  pendingCount: 1,
  activeMemberCount: 5,
};

const leaderSummary: HomeSummary = {
  kind: "committees",
  countywide: false,
  reviewQueues: null,
  committees: {
    termLabel: "2026–2028",
    jurisdictions: [{ cityTown: "ROCHESTER", legDistrict: 17 }],
    summary: SUMMARY,
    top: [
      rollup({
        committeeListId: 7,
        electionDistrict: 7,
        filled: 3,
        pendingCount: 1,
      }),
      rollup({ committeeListId: 12, electionDistrict: 12, filled: 2 }),
    ],
    onlyPendingCommitteeId: 7,
  },
  reports: [
    {
      id: "r1",
      title: "Committee roster",
      requestedAt: new Date("2026-11-18T15:00:00Z"),
      status: JobStatus.COMPLETED,
      fileUrl: "https://files.example/r1.xlsx",
    },
    {
      id: "r2",
      title: "Sign-in sheet",
      requestedAt: new Date("2026-11-17T15:00:00Z"),
      status: JobStatus.FAILED,
      fileUrl: null,
    },
  ],
};

const adminSummary: HomeSummary = {
  kind: "committees",
  countywide: true,
  reviewQueues: { pendingReview: 4, eligibilityFlags: 2, discrepancies: 0 },
  committees: {
    termLabel: "2026–2028",
    jurisdictions: null,
    summary: { ...SUMMARY, pendingCount: 4 },
    top: [],
    onlyPendingCommitteeId: null,
  },
  reports: [],
};

function renderHome(summary: HomeSummary, actingPrivilege: PrivilegeLevel) {
  return render(
    <GlobalContext.Provider
      value={{ actingPrivilege, setActingPrivilege: jest.fn() }}
    >
      <HomeToday greeting="Good evening, Jane" summary={summary} />
    </GlobalContext.Provider>,
  );
}

describe("HomeToday", () => {
  it("shows a Leader their scope, their committees and their pending ED", () => {
    renderHome(leaderSummary, PrivilegeLevel.Leader);

    expect(
      screen.getByRole("heading", { level: 1, name: "Good evening, Jane" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Rochester LD 17 · 2 committees · 3 open seats/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "1 waiting on an Admin" }),
    ).toHaveAttribute("href", "/committees?committee=7&tab=pending");

    const committees = screen.getByRole("region", { name: "My committees" });
    const rows = within(committees).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByRole("link")).toHaveAttribute(
      "href",
      "/committees?committee=7",
    );
    expect(rows[0]).toHaveTextContent(/ED 7.*3\/4 seats filled.*1waiting on an Admin/);
    expect(rows[1]).not.toHaveTextContent(/waiting/);

    expect(
      screen.queryByRole("region", { name: "Needs attention" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("search", { name: "Find a voter" }),
    ).toHaveAttribute("action", "/recordsearch");
  });

  it("links to the pending list when several committees have pending items", () => {
    renderHome(
      {
        ...leaderSummary,
        committees: {
          ...leaderSummary.committees!,
          summary: { ...SUMMARY, pendingCount: 3 },
          onlyPendingCommitteeId: null,
        },
      },
      PrivilegeLevel.Leader,
    );

    expect(
      screen.getByRole("link", { name: "3 waiting on an Admin" }),
    ).toHaveAttribute("href", "/committees?tab=pending&filter=pending");
  });

  it("mentions no Admin when a Leader has nothing pending", () => {
    renderHome(
      {
        ...leaderSummary,
        committees: {
          ...leaderSummary.committees!,
          summary: { ...SUMMARY, pendingCount: 0 },
          top: [rollup({ committeeListId: 7, electionDistrict: 7 })],
          onlyPendingCommitteeId: null,
        },
      },
      PrivilegeLevel.Leader,
    );

    expect(
      screen.getByText(/Rochester LD 17 · 2 committees · 3 open seats/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/waiting/)).not.toBeInTheDocument();
  });

  it("opens a ready report's file and sends a failed one to Reports", () => {
    renderHome(leaderSummary, PrivilegeLevel.Leader);

    const reports = screen.getByRole("region", { name: "Recent reports" });
    const [ready, failed] = within(reports).getAllByRole("link", {
      name: /Committee roster|Sign-in sheet/,
    });
    expect(ready).toHaveAttribute("href", "https://files.example/r1.xlsx");
    expect(ready).toHaveAttribute("target", "_blank");
    expect(ready).toHaveTextContent("Ready");
    expect(failed).toHaveAttribute("href", "/reports");
    expect(failed).toHaveTextContent("Failed");
  });

  it("gives an Admin the review queues and no committee list", () => {
    renderHome(adminSummary, PrivilegeLevel.Admin);

    expect(
      screen.getByText("Countywide · 2 committees · 3 open seats"),
    ).toBeInTheDocument();
    // The pending count lives in Needs attention, not twice on the page.
    expect(
      screen.queryByText(/waiting on an Admin/),
    ).not.toBeInTheDocument();

    const queues = screen.getByRole("region", { name: "Needs attention" });
    expect(
      within(queues).getByRole("link", { name: /Pending review 4 open/ }),
    ).toHaveAttribute("href", "/committees/requests");
    expect(
      within(queues).getByRole("link", { name: /Eligibility Flags 2 open/ }),
    ).toHaveAttribute("href", "/admin/eligibility-flags");
    // Empty queues are left out; labels match the Admin sidebar.
    expect(
      within(queues).queryByRole("link", { name: /Discrepancies/ }),
    ).not.toBeInTheDocument();

    // A county's "top five" would be arbitrary empty EDs, so Admins get no list.
    expect(
      screen.queryByRole("region", { name: "My committees" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Gates ED 9/)).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Recent reports" })).getByText(
        /No reports yet/,
      ),
    ).toBeInTheDocument();
  });

  it("hides the Admin shortcuts while a Developer acts as a Leader", () => {
    renderHome(adminSummary, PrivilegeLevel.Leader);

    expect(
      screen.queryByRole("region", { name: "Needs attention" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/waiting on an Admin/),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/^Countywide · 2 committees/)).toBeInTheDocument();
  });

  it("says all clear when every review queue is empty", () => {
    renderHome(
      {
        ...adminSummary,
        reviewQueues: {
          pendingReview: 0,
          eligibilityFlags: 0,
          discrepancies: 0,
        },
      },
      PrivilegeLevel.Admin,
    );

    const queues = screen.getByRole("region", { name: "Needs attention" });
    expect(within(queues).getByText(/All clear/)).toBeInTheDocument();
    expect(within(queues).queryAllByRole("link")).toHaveLength(0);
  });

  it("names the View all link for screen readers", () => {
    renderHome(leaderSummary, PrivilegeLevel.Leader);
    expect(
      screen.getByRole("link", { name: "View all committees" }),
    ).toHaveAttribute("href", "/committees");
  });

  it("gives a Leader with no assignments the empty-scope panel", () => {
    const summary: HomeSummary = {
      ...leaderSummary,
      committees: {
        ...leaderSummary.committees!,
        jurisdictions: [],
        summary: { ...SUMMARY, edCount: 0, vacant: 0, pendingCount: 0 },
        top: [],
        onlyPendingCommitteeId: null,
      },
    };
    renderHome(summary, PrivilegeLevel.Leader);

    expect(
      screen.getByRole("heading", { name: "No committees to show" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/no committees assigned for the 2026–2028 term/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/open seats/)).not.toBeInTheDocument();
  });

  it("points an Admin with no active term at Committee Terms", () => {
    renderHome(
      { ...adminSummary, committees: null, reviewQueues: null },
      PrivilegeLevel.Admin,
    );

    expect(
      screen.getByRole("heading", { name: "No active term" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Committee Terms" }),
    ).toHaveAttribute("href", "/admin/terms");
  });

  it("tells a Leader with no active term that an Admin starts one", () => {
    renderHome({ ...leaderSummary, committees: null }, PrivilegeLevel.Leader);
    expect(
      screen.getByText("Committees appear here once an Admin starts a term."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Committee Terms" }),
    ).not.toBeInTheDocument();
  });

  it("hides the Committee Terms link while a Developer acts as a Leader", () => {
    renderHome(
      { ...adminSummary, committees: null, reviewQueues: null },
      PrivilegeLevel.Leader,
    );
    expect(
      screen.getByText("Committees appear here once an Admin starts a term."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Committee Terms" }),
    ).not.toBeInTheDocument();
  });

  it("keeps a user's own reports under the no-access panel", () => {
    renderHome(
      { kind: "basic", reports: leaderSummary.reports },
      PrivilegeLevel.ReadAccess,
    );

    expect(
      screen.getByText(/Committee rosters are for Leaders and Admins/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Recent reports" }),
    ).toBeInTheDocument();
  });

  it("tells a user without committee access how to get it", () => {
    renderHome({ kind: "basic", reports: [] }, PrivilegeLevel.ReadAccess);

    expect(
      screen.getByRole("heading", { name: "No committee access yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("search", { name: "Find a voter" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Recent reports" }),
    ).not.toBeInTheDocument();
  });
});

describe("jurisdictionLabel", () => {
  it("names each town, with its LD when narrowed", () => {
    expect(
      jurisdictionLabel([
        { cityTown: "ROCHESTER", legDistrict: 17 },
        { cityTown: "NORTH CHILI", legDistrict: null },
      ]),
    ).toBe("Rochester LD 17, North Chili");
  });
});

it("shows a town without districts by name alone", () => {
  const { container } = renderHome(
    {
      ...leaderSummary,
      committees: {
        ...leaderSummary.committees!,
        jurisdictions: [
          { cityTown: "WHEATLAND", legDistrict: null },
          { cityTown: "ROCHESTER", legDistrict: 17 },
        ],
        top: [
          rollup({ cityTown: "WHEATLAND", legDistrict: -1, electionDistrict: 3 }),
          rollup({ committeeListId: 2 }),
        ],
      },
    },
    PrivilegeLevel.Leader,
  );
  expect(container).toHaveTextContent("Wheatland");
  expect(container).toHaveTextContent("LD 17");
  expect(container).not.toHaveTextContent(/LD -1|LD 0/);
});
