/**
 * RecordsList records `record_search_performed` (field names and counts, never
 * values) and `voter_details_opened` for PostHog.
 */
import React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { PrivilegeLevel } from "@prisma/client";
import { RecordsList } from "~/app/recordsearch/RecordsList";
import { clearSavedRecordSearch } from "~/lib/savedRecordSearch";
import { GlobalContext } from "~/components/providers/GlobalContext";
import {
  createMockDropdownLists,
  renderWithVoterSearchProvider,
} from "../../utils/searchTestUtils";
import { createMockVoterRecord } from "../../utils/testUtils";
import {
  fetchJsonResponse,
  installFetchMock,
  mockRealPrivilegeHierarchy,
  type FetchMockImpl,
} from "../../utils/mocks";

const mockCapture = jest.fn<void, unknown[]>();
jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: (...args: unknown[]) => mockCapture(...args) },
}));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("next-auth/react", () => ({
  useSession: () => ({
    status: "authenticated",
    data: { user: { privilegeLevel: "Admin" } },
  }),
}));
// The search form isn't under test: a button that submits a street search,
// and one that switches to advanced mode.
jest.mock("~/app/recordsearch/VoterRecordSearch", () => ({
  __esModule: true,
  default: function VoterRecordSearchStub({
    handleSubmit,
    onModeChange,
  }: {
    handleSubmit: (rows: unknown[]) => Promise<void>;
    onModeChange: (mode: "simple" | "advanced") => void;
  }) {
    return (
      <>
        <button type="button" onClick={() => onModeChange("advanced")}>
          Advanced
        </button>
        <button
          type="button"
          onClick={() =>
            void handleSubmit([
              {
                name: "street",
                displayName: "Street",
                type: "Street",
                value: "MAIN ST",
                compoundType: false,
              },
              {
                name: "lastName",
                displayName: "Last Name",
                type: "String",
                value: "SAMPLE",
                compoundType: false,
              },
            ])
          }
        >
          Search
        </button>
      </>
    );
  },
}));

const captured = (event: string) =>
  mockCapture.mock.calls
    .filter(([name]) => name === event)
    .map(([, props]) => props);

async function search(response: FetchMockImpl) {
  installFetchMock(response);
  renderWithVoterSearchProvider(
    <GlobalContext.Provider
      value={{
        actingPrivilege: PrivilegeLevel.Admin,
        setActingPrivilege: jest.fn(),
      }}
    >
      <RecordsList dropdownList={createMockDropdownLists()} />
    </GlobalContext.Provider>,
  );
  await userEvent.setup().click(screen.getByRole("button", { name: "Search" }));
}

beforeEach(() => {
  clearSavedRecordSearch();
  mockCapture.mockClear();
  mockRealPrivilegeHierarchy();
  window.localStorage.clear();
});

describe("RecordsList analytics", () => {
  it("records the search with field names and the result count, not values", async () => {
    await search(async () =>
      fetchJsonResponse({
        data: [createMockVoterRecord({ VRCNUM: "A1", lastName: "SAMPLE" })],
        totalRecords: 1,
      }),
    );
    await screen.findAllByText(/SAMPLE/);

    const [props] = captured("record_search_performed");
    expect(props).toEqual({
      mode: "simple",
      criteria_fields: ["lastName", "street"],
      result_count: 1,
      duration_ms: expect.any(Number) as unknown,
      outcome: "success",
    });
    expect(JSON.stringify(props)).not.toMatch(/MAIN ST|SAMPLE/);
  });

  it("records the mode the search was sent in, not one switched to mid-search", async () => {
    let respond: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => (respond = resolve));
    await search(async () => {
      await answered;
      return fetchJsonResponse({ data: [], totalRecords: 0 });
    });
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Advanced" }));
    respond();

    await waitFor(() =>
      expect(captured("record_search_performed")).toHaveLength(1),
    );
    expect(captured("record_search_performed")).toEqual([
      expect.objectContaining({ mode: "simple", result_count: 0 }),
    ]);
  });

  it("records advanced mode when the search is sent in it", async () => {
    installFetchMock(async () =>
      fetchJsonResponse({ data: [], totalRecords: 0 }),
    );
    renderWithVoterSearchProvider(
      <GlobalContext.Provider
        value={{
          actingPrivilege: PrivilegeLevel.Admin,
          setActingPrivilege: jest.fn(),
        }}
      >
        <RecordsList dropdownList={createMockDropdownLists()} />
      </GlobalContext.Provider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Advanced" }));
    await user.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() =>
      expect(captured("record_search_performed")).toEqual([
        expect.objectContaining({ mode: "advanced" }),
      ]),
    );
  });

  it("records opening a voter's details", async () => {
    await search(async () =>
      fetchJsonResponse({
        data: [createMockVoterRecord({ VRCNUM: "A1" })],
        totalRecords: 1,
      }),
    );
    const row = await within(
      await screen.findByRole("list", { name: "Voter records" }),
    ).findByRole("button");
    // The first voter's details show by default; only choosing a row counts.
    expect(captured("voter_details_opened")).toEqual([]);
    await userEvent.setup().click(row);

    expect(captured("voter_details_opened")).toEqual([{ from: "" }]);
  });
});

describe("RecordsList failed search", () => {
  it("says the search failed, not that no voters were found, when a search after a good one fails", async () => {
    let fail = false;
    await search(async () =>
      fail
        ? fetchJsonResponse({ error: "boom" }, 500)
        : fetchJsonResponse({ data: [], totalRecords: 0 }),
    );
    expect(await screen.findByText("No voters found")).toBeInTheDocument();

    fail = true;
    await userEvent.setup().click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() =>
      expect(captured("record_search_performed").at(-1)).toMatchObject({ outcome: "error" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Search failed");
    expect(screen.queryByText("No voters found")).not.toBeInTheDocument();
  });
});
