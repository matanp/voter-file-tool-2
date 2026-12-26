/**
 * Record search simple/advanced toggle: simple mode is the name box alone, advanced is the
 * criteria builder alone, and the browser remembers the last mode used.
 */
import React from "react";
import {
  screen,
  act,
  render,
  renderHook,
  waitFor,
  within,
} from "@testing-library/react";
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
import type { SearchField } from "~/types/searchFields";
import {
  SEARCH_MODE_STORAGE_KEY,
  useSearchModePreference,
  type SearchMode,
} from "~/lib/useSearchModePreference";

const nameValues = (rows: SearchField[]) => {
  const row = rows.find((r) => r.compoundType && r.name === "name");
  if (!row?.compoundType) return {};
  return Object.fromEntries(row.fields.map((f) => [f.name, f.value]));
};

/** Renders the search with mode held in state, as RecordsList does. */
const renderWithMode = (initialMode: SearchMode) => {
  const user = userEvent.setup();
  const handleSubmit = jest
    .fn<Promise<void>, [SearchField[]]>()
    .mockResolvedValue(undefined);
  const Harness = () => {
    const [mode, setMode] = React.useState<SearchMode>(initialMode);
    return (
      <VoterRecordSearch
        {...createMockVoterRecordSearchProps({ handleSubmit })}
        mode={mode}
        onModeChange={setMode}
      />
    );
  };
  renderWithVoterSearchProvider(<Harness />);
  const submittedRows = () => firstCallArg<SearchField[]>(handleSubmit);
  return { user, handleSubmit, submittedRows };
};

const builder = () => screen.queryByRole("group", { name: "Search criteria" });

describe("Record search simple/advanced toggle", () => {
  beforeEach(() => {
    cleanupMocks();
    window.localStorage.clear();
  });

  it("shows only the name box and Search in simple mode", () => {
    renderWithMode("simple");

    expect(screen.getByLabelText("First name")).toBeInTheDocument();
    expect(screen.getByLabelText("Last name")).toBeInTheDocument();
    expect(builder()).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add filter" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Search$/ })).toHaveTextContent(
      "Search",
    );
    expect(screen.getByRole("button", { name: /^Search$/ })).toHaveAttribute(
      "title",
      "Search (Ctrl+Enter)",
    );
  });

  it("searches by the typed name in simple mode", async () => {
    const { user, handleSubmit, submittedRows } = renderWithMode("simple");

    await user.type(screen.getByLabelText("First name"), "John");
    await user.type(screen.getByLabelText("Last name"), "Smith{Enter}");

    expect(handleSubmit).toHaveBeenCalledTimes(1);
    expect(submittedRows()).toHaveLength(1);
    expect(nameValues(submittedRows())).toEqual({
      firstName: ["John"],
      lastName: ["Smith"],
    });
  });

  it("shows only the criteria builder in advanced mode", () => {
    renderWithMode("advanced");

    expect(builder()).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Search by name" }),
    ).not.toBeInTheDocument();
  });

  it("focuses Add filter when opening advanced search without criteria", async () => {
    const { user } = renderWithMode("simple");

    await user.click(screen.getByRole("button", { name: "Advanced search →" }));

    expect(screen.getByRole("button", { name: "Add filter" })).toHaveFocus();
  });

  it("moves the typed name into the builder's Name row and back", async () => {
    const { user } = renderWithMode("simple");

    await user.type(screen.getByLabelText("First name"), "John");
    await user.type(screen.getByLabelText("Last name"), "Smith");
    await user.click(screen.getByRole("button", { name: "Advanced search →" }));

    expect(
      filterChips().map((chip) => chip.getAttribute("aria-label")),
    ).toEqual(["Edit filter Name: First name: John, Last name: Smith"]);

    expect(filterChips()[0]).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "← Simple search" }));
    expect(screen.getByLabelText("First name")).toHaveValue("John");
    expect(screen.getByLabelText("Last name")).toHaveValue("Smith");
  });

  it("clears a builder name that was emptied in simple mode", async () => {
    const { user } = renderWithMode("advanced");

    const editor = await addFilter(user, "Name");
    await user.type(
      within(editor).getByPlaceholderText("Enter First Name(s)"),
      "Jane{Enter}",
    );
    await user.click(screen.getByRole("button", { name: "← Simple search" }));
    await waitFor(() =>
      expect(screen.getByLabelText("First name")).toHaveValue("Jane"),
    );

    await user.clear(screen.getByLabelText("First name"));
    await user.click(screen.getByRole("button", { name: "Advanced search →" }));
    expect(builder()).toBeInTheDocument();
    expect(
      filterChips().map((chip) => chip.getAttribute("aria-label")),
    ).toEqual(["Edit filter Name: blank, enter a name"]);
  });

  it("searches by the box alone in simple mode, keeping hidden builder criteria for advanced", async () => {
    const { user, handleSubmit, submittedRows } = renderWithMode("advanced");

    // Two first names in the builder: too many for the simple box to show.
    const editor = await addFilter(user, "Name");
    const firstNames = within(editor).getByPlaceholderText(
      "Enter First Name(s)",
    );
    await user.type(firstNames, "Jane{Enter}");
    await user.type(firstNames, "Ann{Enter}");
    await user.click(screen.getByRole("button", { name: "← Simple search" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Last name")).toBeInTheDocument(),
    );
    expect(screen.getByLabelText("First name")).toHaveValue("");

    await user.type(screen.getByLabelText("Last name"), "Smith");
    await user.click(screen.getByRole("button", { name: /^Search$/ }));

    expect(handleSubmit).toHaveBeenCalledTimes(1);
    expect(submittedRows().map((r) => r.name)).toEqual(["name"]);
    expect(nameValues(submittedRows())).toEqual({ lastName: ["Smith"] });

    await user.click(screen.getByRole("button", { name: "Advanced search →" }));
    expect(
      filterChips().map((chip) => chip.getAttribute("aria-label")),
    ).toEqual(["Edit filter Name: First name: Jane, Ann, Last name: Smith"]);
  });

  it("keeps a blank filter across a switch to simple search and back", async () => {
    const { user } = renderWithMode("advanced");
    await addFilter(user, "Date of Birth");

    await user.click(screen.getByRole("button", { name: "← Simple search" }));
    await user.click(
      await screen.findByRole("button", { name: "Advanced search →" }),
    );

    expect(
      filterChips().map((chip) => chip.getAttribute("aria-label")),
    ).toEqual(["Edit filter Date of Birth: blank, pick a date"]);
  });

  it("carries a builder name that was typed but not yet a chip", async () => {
    const { user } = renderWithMode("advanced");

    const editor = await addFilter(user, "Name");
    await user.type(
      within(editor).getByPlaceholderText("Enter First Name(s)"),
      "John",
    );
    await user.click(screen.getByRole("button", { name: "← Simple search" }));

    await waitFor(() =>
      expect(screen.getByLabelText("First name")).toHaveValue("John"),
    );

    await user.click(screen.getByRole("button", { name: "Advanced search →" }));
    expect(filterChips()[0]).toHaveAccessibleName(
      expect.stringContaining("First name: John"),
    );
  });
});

describe("useSearchModePreference", () => {
  beforeEach(() => window.localStorage.clear());

  it("defaults to simple", () => {
    const { result } = renderHook(() => useSearchModePreference());
    expect(result.current.ready).toBe(true);
    expect(result.current.mode).toBe("simple");
  });

  it("does not reveal a stored advanced mode as simple", () => {
    window.localStorage.setItem(SEARCH_MODE_STORAGE_KEY, "advanced");
    const seen: { mode: SearchMode; ready: boolean }[] = [];
    const Probe = () => {
      const { mode, ready } = useSearchModePreference();
      seen.push({ mode, ready });
      return null;
    };
    render(<Probe />);

    expect(seen[0]).toEqual({ mode: "simple", ready: false });
    expect(seen.at(-1)).toEqual({ mode: "advanced", ready: true });
    expect(
      seen.filter((entry) => entry.ready && entry.mode === "simple"),
    ).toEqual([]);
  });

  it("restores and saves the last mode", () => {
    window.localStorage.setItem(SEARCH_MODE_STORAGE_KEY, "advanced");
    const { result } = renderHook(() => useSearchModePreference());
    expect(result.current.ready).toBe(true);
    expect(result.current.mode).toBe("advanced");

    act(() => result.current.setMode("simple"));
    expect(result.current.mode).toBe("simple");
    expect(window.localStorage.getItem(SEARCH_MODE_STORAGE_KEY)).toBe("simple");
  });

  it("ignores an unrecognised stored value", () => {
    window.localStorage.setItem(SEARCH_MODE_STORAGE_KEY, "bogus");
    const { result } = renderHook(() => useSearchModePreference());
    expect(result.current.ready).toBe(true);
    expect(result.current.mode).toBe("simple");
  });

  it("still switches modes when storage throws", () => {
    const spy = jest
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const { result } = renderHook(() => useSearchModePreference());
    act(() => result.current.setMode("advanced"));
    expect(result.current.mode).toBe("advanced");
    spy.mockRestore();
  });
});
