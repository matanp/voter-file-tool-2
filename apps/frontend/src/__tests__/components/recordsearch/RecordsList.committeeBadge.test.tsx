/**
 * RecordsList shows the committee badge (ticket 08) only for acting roles of
 * Leader and up: a Developer acting as ReadAccess still receives
 * `activeCommittee` from the API (real role) but sees what ReadAccess would.
 * The page is the one caller that asks the route for it (`includeCommittee`),
 * and only when the real (session) role is Leader or above.
 */
import React from "react";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { PrivilegeLevel } from "@prisma/client";
import { RecordsList } from "~/app/recordsearch/RecordsList";
import { clearSavedRecordSearch } from "~/lib/savedRecordSearch";
import { GlobalContext } from "~/components/providers/GlobalContext";
import type { RecordSearchResult } from "~/lib/recordSearch";
import {
  createMockDropdownLists,
  renderWithVoterSearchProvider,
} from "../../utils/searchTestUtils";
import { createMockVoterRecord } from "../../utils/testUtils";
import {
  fetchJsonResponse,
  installFetchMock,
  mockRealPrivilegeHierarchy,
} from "../../utils/mocks";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
// next-auth/react is ESM-only and not transformed under jest.
let mockRealRole: PrivilegeLevel = PrivilegeLevel.Developer;
jest.mock("next-auth/react", () => ({
  useSession: () => ({
    status: "authenticated",
    data: { user: { privilegeLevel: mockRealRole } },
  }),
}));
// The search form isn't under test: a button that submits an empty search.
jest.mock("~/app/recordsearch/VoterRecordSearch", () => ({
  __esModule: true,
  default: function VoterRecordSearchStub({
    handleSubmit,
  }: {
    handleSubmit: (rows: []) => Promise<void>;
  }) {
    return (
      <button type="button" onClick={() => void handleSubmit([])}>
        Search
      </button>
    );
  },
}));

const MEMBER: RecordSearchResult = {
  ...createMockVoterRecord({
    VRCNUM: "A1",
    firstName: "ALEX",
    lastName: "SAMPLE",
  }),
  activeCommittee: {
    committeeListId: 7,
    cityTown: "GREECE",
    legDistrict: 1,
    electionDistrict: 5,
  },
  homeCommittee: {
    committeeListId: 9,
    cityTown: "GREECE",
    legDistrict: 1,
    electionDistrict: 8,
    openSeats: 1,
  },
};
const SPOKEN =
  "Committee member: GREECE, Legislative District 1, Election District 5";

async function searchActingAs(actingPrivilege: PrivilegeLevel) {
  const fetchMock = installFetchMock(async () =>
    fetchJsonResponse({ data: [MEMBER], totalRecords: 1 }),
  );
  renderWithVoterSearchProvider(
    <GlobalContext.Provider
      value={{ actingPrivilege, setActingPrivilege: jest.fn() }}
    >
      <RecordsList dropdownList={createMockDropdownLists()} />
    </GlobalContext.Provider>,
  );
  await userEvent.setup().click(screen.getByRole("button", { name: "Search" }));
  // jsdom counts as desktop, so the row and the first voter's details both show.
  expect((await screen.findAllByText(/^ALEX .*SAMPLE/)).length).toBe(2);
  return fetchMock;
}

beforeEach(() => {
  clearSavedRecordSearch();
  mockRealRole = PrivilegeLevel.Developer;
  mockRealPrivilegeHierarchy();
  window.localStorage.clear();
});

describe("RecordsList committee badge", () => {
  it("hides the badge when acting as ReadAccess, even though the API sent it", async () => {
    await searchActingAs(PrivilegeLevel.ReadAccess);
    expect(screen.queryByText(SPOKEN)).not.toBeInTheDocument();
    expect(screen.queryByText("Member")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("asks the route for committee membership whatever the acting role", async () => {
    const fetchMock = await searchActingAs(PrivilegeLevel.ReadAccess);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("/api/fetchFilteredData");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      includeCommittee: true,
    });
  });

  it.each([PrivilegeLevel.ReadAccess, PrivilegeLevel.RequestAccess])(
    "does not ask for committee membership when the real role is %s",
    async (realRole) => {
      mockRealRole = realRole;
      const fetchMock = await searchActingAs(realRole);
      const [, init] = fetchMock.mock.calls[0] ?? [];
      expect(JSON.parse(String(init?.body))).toMatchObject({
        includeCommittee: false,
      });
    },
  );

  it("shows the badge when acting as Leader", async () => {
    await searchActingAs(PrivilegeLevel.Leader);
    expect(
      screen.getByRole("button", { name: /ALEX.*, committee Member/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: SPOKEN })).toHaveAttribute(
      "href",
      "/committees?committee=7&tab=roster",
    );
  });
});
