/**
 * Record search quick name box (leader feedback 2026-11-11 #06): the first/last name box that is
 * simple mode's whole search. Also covers one-Search searches from the advanced criteria builder's
 * filter editor inputs, whose typed text only becomes a chip on blur.
 */
import React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import VoterRecordSearch from "~/app/recordsearch/VoterRecordSearch";
import {
  addFilter,
  createMockVoterRecordSearchProps,
  filterChips,
  renderWithVoterSearchProvider,
  cleanupMocks,
} from "~/__tests__/utils/searchTestUtils";
import { firstCallArg } from "~/__tests__/utils/testUtils";
import { SearchFieldProcessor } from "~/lib/searchFieldProcessor";
import type { SearchField } from "~/types/searchFields";
import type { SearchMode } from "~/lib/useSearchModePreference";

const nameValues = (rows: SearchField[]) => {
  const row = rows.find((r) => r.compoundType && r.name === "name");
  if (!row?.compoundType) return {};
  return Object.fromEntries(row.fields.map((f) => [f.name, f.value]));
};

const renderSearch = (mode: SearchMode = "advanced") => {
  const user = userEvent.setup();
  const handleSubmit = jest
    .fn<Promise<void>, [SearchField[]]>()
    .mockResolvedValue(undefined);
  renderWithVoterSearchProvider(
    <VoterRecordSearch
      {...createMockVoterRecordSearchProps({ handleSubmit, mode })}
    />,
  );
  const submittedRows = () => firstCallArg<SearchField[]>(handleSubmit);
  return { user, handleSubmit, submittedRows };
};

describe("Record search quick name box", () => {
  beforeEach(() => cleanupMocks());

  it("searches the typed name with one Submit, no chip step", async () => {
    const { user, handleSubmit, submittedRows } = renderSearch("simple");

    await user.type(screen.getByLabelText("First name"), "John");
    await user.type(screen.getByLabelText("Last name"), "Smith");
    await user.click(screen.getByRole("button", { name: /^Search$/ }));

    expect(handleSubmit).toHaveBeenCalledTimes(1);
    expect(submittedRows().filter((r) => r.name === "name")).toHaveLength(1);
    expect(nameValues(submittedRows())).toEqual({
      firstName: ["John"],
      lastName: ["Smith"],
    });
  });

  it("submits on Enter from the name box", async () => {
    const { user, handleSubmit, submittedRows } = renderSearch("simple");

    await user.type(screen.getByLabelText("Last name"), "Smith{Enter}");

    expect(handleSubmit).toHaveBeenCalledTimes(1);
    expect(nameValues(submittedRows())).toStrictEqual({ lastName: ["Smith"] });
    expect(
      SearchFieldProcessor.convertSearchFieldsToSearchQuery(submittedRows()),
    ).toStrictEqual([{ field: "lastName", values: ["Smith"] }]);
  });
});

describe("Record search criteria builder, one Search", () => {
  beforeEach(() => cleanupMocks());

  it("searches text still typed in a builder input", async () => {
    const { user, handleSubmit, submittedRows } = renderSearch();
    const editor = await addFilter(user, "Name");
    const input = within(editor).getByPlaceholderText("Enter First Name(s)");

    await user.type(input, "Jane");
    await user.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
    expect(nameValues(submittedRows())).toEqual({ firstName: ["Jane"] });
    // The typed text became the filter's chip.
    await waitFor(() =>
      expect(filterChips()[0]).toHaveAccessibleName(
        expect.stringContaining("First name: Jane"),
      ),
    );
  });

  it("searches text still typed in a builder input on Ctrl+Enter", async () => {
    const { user, handleSubmit, submittedRows } = renderSearch();
    const editor = await addFilter(user, "Name");

    await user.type(
      within(editor).getByPlaceholderText("Enter Last Name(s)"),
      "Smith{Control>}{Enter}{/Control}",
    );

    await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
    expect(nameValues(submittedRows())).toEqual({ lastName: ["Smith"] });
  });

  it("still submits when the typed text repeats an existing chip", async () => {
    const { user, handleSubmit, submittedRows } = renderSearch();
    const editor = await addFilter(user, "Name");
    const input = within(editor).getByPlaceholderText("Enter First Name(s)");

    await user.type(input, "Jane{Enter}");
    await user.type(input, "Jane");
    await user.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
    expect(nameValues(submittedRows())).toEqual({ firstName: ["Jane"] });
  });

  it("prefills and runs a name passed in from the URL, once", async () => {
    const handleSubmit = jest
      .fn<Promise<void>, [SearchField[]]>()
      .mockResolvedValue(undefined);
    const { rerender } = renderWithVoterSearchProvider(
      <VoterRecordSearch
        {...createMockVoterRecordSearchProps({
          handleSubmit,
          mode: "simple",
          initialQuickName: { firstName: "Jane", lastName: "Doe" },
        })}
      />,
    );

    await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
    expect(nameValues(firstCallArg<SearchField[]>(handleSubmit))).toEqual({
      firstName: ["Jane"],
      lastName: ["Doe"],
    });
    expect(screen.getByLabelText("First name")).toHaveValue("Jane");
    expect(screen.getByLabelText("Last name")).toHaveValue("Doe");

    rerender(
      <VoterRecordSearch
        {...createMockVoterRecordSearchProps({
          handleSubmit,
          mode: "simple",
          initialQuickName: { firstName: "Jane", lastName: "Doe" },
        })}
      />,
    );
    expect(handleSubmit).toHaveBeenCalledTimes(1);
  });

  it("removes only the deep-link names from the URL", async () => {
    window.history.replaceState(
      null,
      "",
      "/recordsearch?firstName=Jane&lastName=Doe&qa_agent=1",
    );
    const handleSubmit = jest
      .fn<Promise<void>, [SearchField[]]>()
      .mockResolvedValue(undefined);
    renderWithVoterSearchProvider(
      <VoterRecordSearch
        {...createMockVoterRecordSearchProps({
          handleSubmit,
          mode: "simple",
          initialQuickName: { firstName: "Jane", lastName: "Doe" },
        })}
      />,
    );

    await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
    expect(window.location.pathname).toBe("/recordsearch");
    expect(window.location.search).toBe("?qa_agent=1");
    window.history.replaceState(null, "", "/");
  });

  it("waits for the session before running the URL name search", async () => {
    const handleSubmit = jest
      .fn<Promise<void>, [SearchField[]]>()
      .mockResolvedValue(undefined);
    renderWithVoterSearchProvider(
      <VoterRecordSearch
        {...createMockVoterRecordSearchProps({
          handleSubmit,
          mode: "simple",
          isAuthenticated: false,
          initialQuickName: { firstName: "Jane", lastName: "" },
        })}
      />,
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(handleSubmit).not.toHaveBeenCalled();
  });
});
