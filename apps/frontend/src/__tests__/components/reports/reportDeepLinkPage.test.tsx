import { render, screen } from "@testing-library/react";
import { PrivilegeLevel } from "@prisma/client";
import { redirect } from "next/navigation";
import ChangesReportsPage from "~/app/changes-reports/page";
import CommitteeRosterReportsPage from "~/app/committee-roster-reports/page";
import PetitionOutcomesReportsPage from "~/app/petition-outcomes-reports/page";
import SignInSheetReportsPage from "~/app/sign-in-sheet-reports/page";
import VacancyReportsPage from "~/app/vacancy-reports/page";
import WeightSummaryReportsPage from "~/app/weight-summary-reports/page";
import { createMockSession } from "../../utils/testUtils";
import { mockAuthSession, mockRealPrivilegeHierarchy } from "../../utils/mocks";

jest.mock("next/navigation", () => ({
  redirect: jest.fn((url: string) => {
    throw new Error(`redirect ${url}`);
  }),
}));

const signInAs = (privilegeLevel: PrivilegeLevel) =>
  mockAuthSession(createMockSession({ user: { privilegeLevel } }));

beforeEach(() => {
  jest.mocked(redirect).mockClear();
  mockRealPrivilegeHierarchy();
});

const LEADER_PAGES = [
  ["committeeRoster", CommitteeRosterReportsPage],
  ["signInSheet", SignInSheetReportsPage],
  ["designationWeightSummary", WeightSummaryReportsPage],
  ["vacancyReport", VacancyReportsPage],
  ["changesReport", ChangesReportsPage],
] as const;
const ALL_PAGES = [
  ...LEADER_PAGES,
  ["petitionOutcomesReport", PetitionOutcomesReportsPage],
] as const;

describe("the scoped reports' own URLs", () => {
  it.each(ALL_PAGES)("%s opens its drawer for an Admin", async (type, Page) => {
    signInAs(PrivilegeLevel.Admin);
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      `redirect /reports?new=${type}`,
    );
  });

  it.each(LEADER_PAGES)("%s opens for a Leader", async (type, Page) => {
    signInAs(PrivilegeLevel.Leader);
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      `redirect /reports?new=${type}`,
    );
  });

  it.each([
    [
      "a Leader on Petition Outcomes",
      PrivilegeLevel.Leader,
      PetitionOutcomesReportsPage,
    ],
    [
      "RequestAccess on a Leader report",
      PrivilegeLevel.RequestAccess,
      VacancyReportsPage,
    ],
  ])("denies %s", async (_case, privilege, Page) => {
    signInAs(privilege);
    render(await Page({ searchParams: Promise.resolve({}) }));
    expect(
      screen.getByText("You don't have access to this page"),
    ).toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("sends a signed-out visitor on to /reports, which asks them to sign in", async () => {
    mockAuthSession(null);
    await expect(
      VacancyReportsPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("redirect /reports?new=vacancyReport");
  });

  it("keeps the URL's other params", async () => {
    signInAs(PrivilegeLevel.Admin);
    await expect(
      VacancyReportsPage({ searchParams: Promise.resolve({ qa_agent: "1" }) }),
    ).rejects.toThrow("redirect /reports?qa_agent=1&new=vacancyReport");
  });
});
