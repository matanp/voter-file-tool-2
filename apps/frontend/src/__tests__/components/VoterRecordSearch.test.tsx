/**
 * The advanced criteria builder (ui-makeover/12): criteria as removable chips, "Add filter"
 * opening an editor (a popover, a bottom sheet on phones), and one Search button.
 */
import React from "react";
import { flushSync } from "react-dom";
import {
  act,
  createEvent,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import VoterRecordSearch from "~/app/recordsearch/VoterRecordSearch";
import type { SearchField } from "~/types/searchFields";
import {
  addFilter,
  createMockVoterRecordSearchProps,
  createMockDropdownLists,
  filterChips,
  filterEditor,
  renderWithVoterSearchProvider,
  cleanupMocks,
} from "~/__tests__/utils/searchTestUtils";
import { firstCallArg } from "~/__tests__/utils/testUtils";

let mockDesktop = true;
jest.mock("~/hooks/useIsDesktop", () => ({
  useIsDesktop: () => mockDesktop,
}));

const renderSearch = (
  overrides: Parameters<typeof createMockVoterRecordSearchProps>[0] = {},
) => {
  const user = userEvent.setup();
  const handleSubmit = jest
    .fn<Promise<void>, [SearchField[]]>()
    .mockResolvedValue(undefined);
  const props = createMockVoterRecordSearchProps({
    handleSubmit,
    ...overrides,
  });
  const view = renderWithVoterSearchProvider(<VoterRecordSearch {...props} />);
  const submittedRows = () => firstCallArg<SearchField[]>(handleSubmit);
  return { user, handleSubmit, submittedRows, props, ...view };
};

const searchButton = () => screen.getByRole("button", { name: "Search" });
const noEditor = () =>
  expect(
    screen.queryByRole("dialog", { name: "Filter" }),
  ).not.toBeInTheDocument();

/** The editor hands focus back on a timer after it closes. */
const afterCloseFocus = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 20)));

/** A tap: a browser sends the mouse events, focus change included, only after the finger lifts. */
const tap = (target: HTMLElement) => {
  for (const name of ["pointerDown", "pointerUp"] as const) {
    const event = createEvent[name](target);
    // jsdom drops it from the event's init, which would make this a mouse press.
    Object.defineProperty(event, "pointerType", { value: "touch" });
    fireEvent(target, event);
  }
  if (fireEvent.mouseDown(target)) act(() => target.focus());
  fireEvent.mouseUp(target);
  fireEvent.click(target);
};

/** Adds a Name filter with a first name, closed with Done. */
const addFirstNameFilter = async (
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) => {
  const editor = await addFilter(user, "Name");
  await user.type(
    within(editor).getByPlaceholderText("Enter First Name(s)"),
    `${name}{Enter}`,
  );
  await user.click(within(editor).getByRole("button", { name: "Done" }));
  await waitFor(noEditor);
};

describe("VoterRecordSearch criteria builder", () => {
  beforeEach(() => {
    cleanupMocks();
    mockDesktop = true;
  });

  describe("layout", () => {
    it("starts with no criteria: Add filter and one Search button", () => {
      renderSearch();

      expect(screen.getByRole("search")).toHaveAttribute(
        "aria-label",
        "Voter record search form",
      );
      expect(screen.getByText("Search criteria")).toHaveClass("sr-only");
      expect(filterChips()).toHaveLength(0);
      expect(
        screen.getByRole("button", { name: "Add filter" }),
      ).toHaveAttribute("title", "Add filter (Ctrl+Shift+Plus)");
      expect(searchButton()).toHaveAttribute("type", "submit");
      expect(searchButton()).toHaveAttribute("title", "Search (Ctrl+Enter)");
      expect(
        screen.queryByRole("button", { name: /Submit/ }),
      ).not.toBeInTheDocument();
      noEditor();
    });

    it("has no destructive-styled controls", async () => {
      const { user, container } = renderSearch();
      await addFirstNameFilter(user, "John");
      await user.click(filterChips()[0]!);

      // At rest; the shared value chips' × still turns red on hover.
      const restingRed = (root: HTMLElement) =>
        [...root.querySelectorAll("*")].flatMap((el) =>
          [...el.classList].filter((c) =>
            /^(bg|text)-(red|destructive)/.test(c),
          ),
        );
      expect(restingRed(container)).toEqual([]);
      expect(restingRed(filterEditor())).toEqual([]);
    });

    it("disables Search and says why when signed out", () => {
      renderSearch({ isAuthenticated: false });
      const button = screen.getByRole("button", {
        name: "Please log in to search voter records",
      });
      expect(button).toBeDisabled();
      expect(button).toHaveTextContent("Search");
    });
  });

  describe("adding and editing filters", () => {
    it("adds a filter as a chip and returns focus to it", async () => {
      const { user } = renderSearch();

      const editor = await addFilter(user, "Name");
      expect(
        within(editor).getByRole("group", { name: "Search criteria 1" }),
      ).toBeInTheDocument();
      await user.type(
        within(editor).getByPlaceholderText("Enter Last Name(s)"),
        "Doe{Enter}",
      );
      await user.click(within(editor).getByRole("button", { name: "Done" }));

      await waitFor(noEditor);
      expect(filterChips()).toHaveLength(1);
      expect(filterChips()[0]).toHaveTextContent("Last name: Doe");
      expect(filterChips()[0]).toHaveFocus();
      expect(filterChips()[0]).toHaveAttribute("aria-expanded", "false");
    });

    it("drops a filter that was closed without a value", async () => {
      const { user } = renderSearch();

      await addFilter(user, "Name");
      expect(filterChips()).toHaveLength(1);
      expect(filterChips()[0]).toHaveTextContent("Name");
      await user.keyboard("{Escape}");

      await waitFor(noEditor);
      expect(filterChips()).toHaveLength(0);
      expect(screen.getByRole("button", { name: "Add filter" })).toHaveFocus();
    });

    it("keeps typed text that wasn't a chip yet when the editor closes", async () => {
      const { user } = renderSearch();

      const editor = await addFilter(user, "Name");
      await user.type(
        within(editor).getByPlaceholderText("Enter First Name(s)"),
        "Jane",
      );
      await user.keyboard("{Escape}");

      await waitFor(noEditor);
      expect(filterChips()[0]).toHaveTextContent("First name: Jane");
    });

    it.each([
      ["main st", "Street: Main St"],
      ["Main", "Street: Main"],
    ])("keeps the typed street %j as %j", async (typed, chip) => {
      const { user } = renderSearch();

      const editor = await addFilter(user, "Address");
      await user.type(
        within(editor).getByPlaceholderText("Enter Street(s)"),
        typed,
      );
      await user.click(within(editor).getByRole("button", { name: "Done" }));

      await waitFor(noEditor);
      expect(filterChips()[0]).toHaveTextContent(chip);
    });

    it("lets the keyboard reach a street suggestion without adding the typed text", async () => {
      const { user } = renderSearch();

      const editor = await addFilter(user, "Address");
      await user.type(
        within(editor).getByPlaceholderText("Enter Street(s)"),
        "Bro",
      );
      const add = await within(editor).findByRole("button", {
        name: "Add (enter)",
      });
      await user.tab();
      expect(add).toHaveFocus();
      await user.keyboard("{Enter}");
      await user.click(within(editor).getByRole("button", { name: "Done" }));

      await waitFor(noEditor);
      expect(filterChips()[0]).toHaveTextContent(/Street: Broadway$/);
    });

    it("adds a street clicked by its name in the suggestions", async () => {
      const { user } = renderSearch();

      const editor = await addFilter(user, "Address");
      await user.type(
        within(editor).getByPlaceholderText("Enter Street(s)"),
        "Bro",
      );
      await user.click(await within(editor).findByText("Broadway"));
      await user.click(within(editor).getByRole("button", { name: "Done" }));

      await waitFor(noEditor);
      expect(filterChips()[0]).toHaveTextContent(/Street: Broadway$/);
    });

    it("reopens a date of birth filter after another filter was edited", async () => {
      const { user } = renderSearch();
      const editor = await addFilter(user, "Date of Birth");
      await user.click(
        within(editor).getByRole("button", { name: "Select date of birth" }),
      );
      await user.click(screen.getAllByRole("gridcell", { name: "15" })[0]!);
      await user.click(screen.getByRole("button", { name: "Done" }));
      await waitFor(noEditor);
      await addFirstNameFilter(user, "John");

      await user.click(
        screen.getByRole("button", { name: /^Edit filter Date of birth/ }),
      );

      expect(
        within(filterEditor()).getByRole("button", {
          name: "Select date of birth",
        }),
      ).toHaveTextContent(/15/);
    });

    it("drops a date of birth filter that has a mode but no date", async () => {
      const { user } = renderSearch();
      const editor = await addFilter(user, "Date of Birth");
      await user.click(
        within(editor).getByRole("button", { name: "Select search type" }),
      );
      await user.click(screen.getByRole("option", { name: "Date Range" }));
      await user.click(screen.getByRole("button", { name: "Done" }));

      await waitFor(noEditor);
      expect(filterChips()).toHaveLength(0);
    });

    // A chip added on mousedown would move the control, or reach the rows after a tap's click.
    it.each(["Done", "Add filter", "Search", "← Simple search"])(
      "keeps typed text pending until the click when %s is pressed",
      async (name) => {
        const { user } = renderSearch();
        const editor = await addFilter(user, "Name");
        const input = within(editor).getByPlaceholderText(
          "Enter First Name(s)",
        );
        await user.type(input, "Jane");

        await user.pointer({
          keys: "[MouseLeft>]",
          target: screen.getByRole("button", { name }),
        });

        expect(input).toHaveFocus();
        expect(input).toHaveValue("Jane");
      },
    );

    it("closes the editor on a click on the form's blank space", async () => {
      const { user } = renderSearch();
      const editor = await addFilter(user, "Name");
      await user.type(
        within(editor).getByPlaceholderText("Enter First Name(s)"),
        "Jane",
      );

      await user.click(screen.getByRole("search"));

      await waitFor(noEditor);
      expect(filterChips()[0]).toHaveTextContent("First name: Jane");
    });

    it.each(["mouse", "touch"])(
      "switches filters on one %s press, keeping typed text",
      async (pointer) => {
        const { user } = renderSearch();
        await addFirstNameFilter(user, "John");
        const editor = await addFilter(user, "Voter ID");
        const input = within(editor).getByPlaceholderText("Enter Voter ID(s)");
        await user.type(input, "12");

        const chip = screen.getByRole("button", {
          name: "Edit filter First name: John",
        });
        if (pointer === "touch") tap(chip);
        else {
          await user.pointer({ keys: "[MouseLeft>]", target: chip });
          expect(input).toHaveFocus();
          await user.pointer({ keys: "[/MouseLeft]", target: chip });
        }

        const firstName = await screen.findByPlaceholderText(
          "Enter First Name(s)",
        );
        expect(filterEditor()).toContainElement(firstName);
        await waitFor(() =>
          expect(filterEditor()).toContainElement(
            document.activeElement as HTMLElement,
          ),
        );
        expect(filterChips()[1]).toHaveTextContent("Voter ID: 12");
      },
    );

    it("removes another filter while text is typed in the editor", async () => {
      const { user } = renderSearch();
      await addFirstNameFilter(user, "John");
      const editor = await addFilter(user, "Voter ID");
      await user.type(
        within(editor).getByPlaceholderText("Enter Voter ID(s)"),
        "12",
      );

      const remove = screen.getByRole("button", {
        name: "Remove filter First name: John",
      });
      await user.pointer({ keys: "[MouseLeft>]", target: remove });
      // Not added on mousedown, which could move the × from under the pointer.
      expect(filterChips()[1]).not.toHaveTextContent("12");
      await user.pointer({ keys: "[/MouseLeft]", target: remove });

      await waitFor(noEditor);
      expect(filterChips()).toHaveLength(1);
      expect(filterChips()[0]).toHaveTextContent("Voter ID: 12");
    });

    it("reopens a chip's filter with its values and edits it in place", async () => {
      const { user } = renderSearch();
      await addFirstNameFilter(user, "John");

      await user.click(filterChips()[0]!);
      const editor = filterEditor();
      expect(filterChips()[0]).toHaveAttribute("aria-expanded", "true");
      expect(within(editor).getByText("John")).toBeInTheDocument();
      await user.type(
        within(editor).getByPlaceholderText("Enter Last Name(s)"),
        "Smith{Enter}",
      );
      await user.click(within(editor).getByRole("button", { name: "Done" }));

      await waitFor(noEditor);
      expect(filterChips()).toHaveLength(1);
      expect(filterChips()[0]).toHaveTextContent(
        "First name: John, Last name: Smith",
      );
    });

    it("doesn't offer a field that already has a filter", async () => {
      const { user } = renderSearch();
      await addFirstNameFilter(user, "John");

      await user.click(screen.getByRole("button", { name: "Add filter" }));
      await user.click(
        within(filterEditor()).getByRole("combobox", {
          name: /Select search field/,
        }),
      );
      expect(screen.getByRole("option", { name: "Party" })).toBeInTheDocument();
      expect(
        screen.queryByRole("option", { name: "Name" }),
      ).not.toBeInTheDocument();
    });

    it("removes a filter with its chip's ×, keeping focus in the builder", async () => {
      const { user } = renderSearch();
      await addFirstNameFilter(user, "John");

      await user.click(
        screen.getByRole("button", {
          name: "Remove filter First name: John",
        }),
      );

      expect(filterChips()).toHaveLength(0);
      expect(screen.getByRole("button", { name: "Add filter" })).toHaveFocus();
      expect(screen.getByRole("status")).toHaveTextContent(
        "Search criteria cleared. Ready for new search.",
      );
    });

    it("removes a filter from inside its editor", async () => {
      const { user } = renderSearch();
      await addFirstNameFilter(user, "John");

      await user.click(filterChips()[0]!);
      await user.click(
        within(filterEditor()).getByRole("button", {
          name: "Remove this filter",
        }),
      );

      await waitFor(noEditor);
      expect(filterChips()).toHaveLength(0);
      expect(screen.getByRole("button", { name: "Add filter" })).toHaveFocus();
    });

    it("opens a new filter with Ctrl+Shift+Plus but not Ctrl+Plus (browser zoom)", async () => {
      renderSearch();

      act(() => {
        document.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "+",
            ctrlKey: true,
            bubbles: true,
          }),
        );
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      noEditor();

      act(() => {
        document.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "=",
            ctrlKey: true,
            shiftKey: true,
            bubbles: true,
          }),
        );
      });
      expect(
        await screen.findByRole("dialog", { name: "Filter" }),
      ).toBeInTheDocument();
    });
  });

  describe("searching", () => {
    it("searches the chips' criteria", async () => {
      const { user, handleSubmit, submittedRows } = renderSearch();
      await addFirstNameFilter(user, "John");

      await user.click(searchButton());

      expect(handleSubmit).toHaveBeenCalledTimes(1);
      expect(submittedRows()).toEqual([
        expect.objectContaining({
          name: "name",
          fields: [
            expect.objectContaining({ name: "firstName", value: ["John"] }),
          ],
        }),
      ]);
    });

    it("searches text still typed in the open editor when Search is clicked", async () => {
      const { user, handleSubmit, submittedRows } = renderSearch();
      const editor = await addFilter(user, "Name");
      await user.type(
        within(editor).getByPlaceholderText("Enter First Name(s)"),
        "Jane",
      );

      await user.click(searchButton());

      await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
      expect(submittedRows()).toEqual([
        expect.objectContaining({
          fields: [
            expect.objectContaining({ name: "firstName", value: ["Jane"] }),
          ],
        }),
      ]);
      await waitFor(noEditor);
      expect(filterChips()[0]).toHaveTextContent("First name: Jane");
    });

    it.each(["Search", "← Simple search"])(
      "keeps typed text when one fast click closes the editor and presses %s",
      async (name) => {
        const onModeChange = jest.fn();
        const { user, handleSubmit, submittedRows, props, rerender } =
          renderSearch({ onModeChange });
        const editor = await addFilter(user, "Name");
        await user.type(
          within(editor).getByPlaceholderText("Enter First Name(s)"),
          "Jane",
        );

        // One act(): the click arrives before the closing editor's chip is in the rows.
        const button = screen.getByRole("button", { name });
        act(() => {
          fireEvent.pointerDown(button);
          fireEvent.click(button);
        });

        if (name === "Search") {
          await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
          expect(submittedRows()).toHaveLength(1);
        } else {
          await waitFor(() =>
            expect(onModeChange).toHaveBeenCalledWith("simple"),
          );
          rerender(<VoterRecordSearch {...props} mode="simple" />);
          expect(screen.getByLabelText("First name")).toHaveValue("Jane");
        }
      },
    );

    it.each([
      ["typed", "Jane"],
      ["added", "Jane{Enter}"],
    ])(
      "leaves focus on Search when it is clicked with %s text in the editor",
      async (_, keys) => {
        const { user, handleSubmit } = renderSearch();
        const editor = await addFilter(user, "Name");
        await user.type(
          within(editor).getByPlaceholderText("Enter First Name(s)"),
          keys,
        );

        await user.click(searchButton());

        await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
        await waitFor(noEditor);
        await afterCloseFocus();
        expect(searchButton()).toHaveFocus();
      },
    );

    it("leaves focus on the mode link when it is clicked with typed text", async () => {
      const onModeChange = jest.fn();
      const { user, props, rerender } = renderSearch({ onModeChange });
      const editor = await addFilter(user, "Name");
      await user.type(
        within(editor).getByPlaceholderText("Enter First Name(s)"),
        "Jane",
      );

      await user.click(screen.getByRole("button", { name: "← Simple search" }));

      await waitFor(() => expect(onModeChange).toHaveBeenCalledWith("simple"));
      rerender(<VoterRecordSearch {...props} mode="simple" />);
      await afterCloseFocus();
      expect(
        screen.getByRole("button", { name: "Advanced search →" }),
      ).toHaveFocus();
    });

    it("searches typed text when Search is tapped", async () => {
      const { user, handleSubmit, submittedRows } = renderSearch();
      const editor = await addFilter(user, "Name");
      await user.type(
        within(editor).getByPlaceholderText("Enter First Name(s)"),
        "Jane",
      );

      tap(searchButton());

      await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
      expect(submittedRows()).toHaveLength(1);
    });

    it("searches on Enter in a single-value input of the editor", async () => {
      const { user, handleSubmit, submittedRows } = renderSearch();
      const editor = await addFilter(user, "District");

      await user.type(
        within(editor).getByPlaceholderText(/Election District/),
        "7{Enter}",
      );

      await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
      expect(submittedRows()).toEqual([
        expect.objectContaining({
          name: "district",
          fields: [
            expect.objectContaining({ name: "electionDistrict", value: 7 }),
          ],
        }),
      ]);
    });

    it("searches with Ctrl+Enter or Cmd+Enter", async () => {
      const { handleSubmit } = renderSearch();

      for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
        handleSubmit.mockClear();
        act(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Enter",
              bubbles: true,
              ...modifier,
            }),
          );
        });
        await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
      }
    });

    describe.each(["Control", "Meta"])("%s+Enter with typed text", (key) => {
      const shortcut = `{${key}>}{Enter}{/${key}}`;

      // A browser lets React re-render between its own key handlers and the shortcut's listener on
      // document. jsdom doesn't, which would hide an input that clears itself on the way.
      const renderBetweenListeners = () => flushSync(() => undefined);
      beforeEach(() => {
        document.documentElement.addEventListener(
          "keydown",
          renderBetweenListeners,
        );
      });
      afterEach(() => {
        document.documentElement.removeEventListener(
          "keydown",
          renderBetweenListeners,
        );
      });

      it.each([
        ["Name", "Enter Last Name(s)", "Okafor", "Last name: Okafor"],
        ["Voter ID", "Enter Voter ID(s)", "12", "Voter ID: 12"],
        ["Address", "Enter Street(s)", "main st", "Street: Main St"],
        // Not the first suggestion: streets match exactly, so that would be a guess.
        ["Address", "Enter Street(s)", "Bro", "Street: Bro"],
      ])(
        "searches once with it included (%s: %s, %s)",
        async (field, placeholder, typed, chip) => {
          const onCriteriaChange = jest.fn();
          const { user, handleSubmit, submittedRows } = renderSearch({
            onCriteriaChange,
          });
          const editor = await addFilter(user, field);
          await user.type(
            within(editor).getByPlaceholderText(placeholder),
            typed,
          );
          if (typed === "Bro") {
            await within(editor).findByRole("button", { name: "Add (enter)" });
          }

          await user.keyboard(shortcut);

          await waitFor(() => expect(handleSubmit).toHaveBeenCalled());
          // Past the submit's own fallback timer, which must not search again.
          await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
          expect(handleSubmit).toHaveBeenCalledTimes(1);
          expect(submittedRows()).toHaveLength(1);
          expect(JSON.stringify(submittedRows())).toContain(
            JSON.stringify([chip.split(": ")[1]]),
          );
          expect(onCriteriaChange).toHaveBeenLastCalledWith([chip]);
        },
      );

      it.each([
        ["highlighted with the arrow keys", "{ArrowDown}"],
        ["focused with Tab", "{Tab}"],
      ])("searches the street suggestion %s", async (_, choose) => {
        const { user, handleSubmit, submittedRows } = renderSearch();
        const editor = await addFilter(user, "Address");
        await user.type(
          within(editor).getByPlaceholderText("Enter Street(s)"),
          "Bro",
        );
        await within(editor).findByRole("button", { name: "Add (enter)" });

        await user.keyboard(choose);
        await user.keyboard(shortcut);

        await waitFor(() => expect(handleSubmit).toHaveBeenCalled());
        await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
        expect(handleSubmit).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(submittedRows())).toContain('["Broadway"]');
      });
    });

    it.each([
      ["Name", "Enter Last Name(s)", "Okafor", "Last name: Okafor"],
      ["Voter ID", "Enter Voter ID(s)", "12", "Voter ID: 12"],
      ["Address", "Enter Street(s)", "Bro", "Street: Broadway"],
    ])(
      "adds the typed value without searching on plain Enter (%s)",
      async (field, placeholder, typed, chip) => {
        const { user, handleSubmit } = renderSearch();
        const editor = await addFilter(user, field);
        const input = within(editor).getByPlaceholderText(placeholder);
        await user.type(input, typed);
        if (field === "Address") {
          await within(editor).findByRole("button", { name: "Add (enter)" });
        }

        await user.keyboard("{Enter}");

        await waitFor(() => expect(filterChips()[0]).toHaveTextContent(chip));
        expect(input).toHaveValue("");
        expect(handleSubmit).not.toHaveBeenCalled();
      },
    );

    it("searches nothing when there are no filters", async () => {
      const { user, handleSubmit } = renderSearch();
      await user.click(searchButton());
      expect(handleSubmit).toHaveBeenCalledWith([]);
    });

    it("prevents the browser's form submission", () => {
      renderSearch();
      const submitEvent = new Event("submit", {
        bubbles: true,
        cancelable: true,
      });
      const preventDefault = jest.spyOn(submitEvent, "preventDefault");
      fireEvent(screen.getByRole("search"), submitEvent);
      expect(preventDefault).toHaveBeenCalled();
    });

    it("logs a failed search", async () => {
      const consoleErrorSpy = jest
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const { user, handleSubmit } = renderSearch();
      handleSubmit.mockRejectedValue(new Error("Submission failed"));

      await user.click(searchButton());

      await waitFor(() =>
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          "Error submitting search:",
          expect.any(Error),
        ),
      );
      consoleErrorSpy.mockRestore();
    });

    it("reports the criteria a search would use as they change", async () => {
      const onCriteriaChange = jest.fn();
      const { user } = renderSearch({ onCriteriaChange });
      expect(onCriteriaChange).toHaveBeenLastCalledWith([]);

      await addFirstNameFilter(user, "John");
      expect(onCriteriaChange).toHaveBeenLastCalledWith(["First name: John"]);
    });
  });

  describe("on a phone", () => {
    beforeEach(() => {
      mockDesktop = false;
    });

    it("edits in a titled bottom sheet that a click outside closes", async () => {
      const { user } = renderSearch();

      await user.click(screen.getByRole("button", { name: "Add filter" }));
      const sheet = filterEditor();
      expect(
        within(sheet).getByRole("heading", { name: "Filter" }),
      ).toBeInTheDocument();
      expect(sheet).toHaveClass("bottom-0");

      // The backdrop: a click on it closes the sheet instead of reaching the page.
      const backdrop = document.querySelector<HTMLElement>(
        'div[aria-hidden="true"].fixed.inset-0',
      );
      expect(backdrop).not.toBeNull();
      await user.click(backdrop!);
      await waitFor(noEditor);
    });
  });

  it("accepts a custom dropdown list", () => {
    renderSearch({
      dropdownList: createMockDropdownLists({ party: ["Custom Party"] }),
    });
    expect(screen.getByRole("search")).toBeInTheDocument();
  });

  it("removes its keyboard listener on unmount", () => {
    const { unmount } = renderSearch();
    const spy = jest.spyOn(document, "removeEventListener");
    unmount();
    expect(spy).toHaveBeenCalledWith("keydown", expect.any(Function));
    spy.mockRestore();
  });
});
