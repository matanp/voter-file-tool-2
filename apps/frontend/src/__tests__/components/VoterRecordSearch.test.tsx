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
  queryFilterEditor,
  renderWithVoterSearchProvider,
  cleanupMocks,
} from "~/__tests__/utils/searchTestUtils";
import { frames, parkPopovers } from "~/__tests__/utils/parkPopovers";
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
const noEditor = () => expect(queryFilterEditor()).not.toBeInTheDocument();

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

type User = ReturnType<typeof userEvent.setup>;
const button = (name: string) => screen.getByRole("button", { name });

/** Adds a filter whether or not the field list is already open. */
const addFilterFromAnywhere = async (user: User, field: string) => {
  if (!screen.queryByRole("dialog", { name: "Add filter" })) {
    await user.click(button("Add filter"));
  }
  await user.click(await screen.findByRole("option", { name: field }));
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
      expect(button).toHaveAttribute(
        "title",
        "Please log in to search voter records",
      );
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
      expect(filterChips()[0]).toHaveAccessibleName(
        expect.stringContaining("Last name: Doe"),
      );
      expect(filterChips()[0]).toHaveFocus();
      expect(filterChips()[0]).toHaveAttribute("aria-expanded", "false");
    });

    it("lists the fields at once from Add filter; Escape adds nothing", async () => {
      const { user } = renderSearch();
      const add = screen.getByRole("button", { name: "Add filter" });

      await user.click(add);
      await screen.findByRole("option", { name: "Name" });
      expect(
        within(filterEditor())
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).toEqual([
        "Voter ID",
        "Name",
        "Address",
        "City / Town",
        "Zip Code",
        "Date of Birth",
        "District",
        "Party",
        "Additional Criteria",
      ]);
      expect(filterEditor()).toContainElement(
        document.activeElement as HTMLElement,
      );
      expect(add).toHaveAttribute("aria-expanded", "true");
      await user.keyboard("{Escape}");

      await waitFor(noEditor);
      expect(filterChips()).toHaveLength(0);
      expect(add).toHaveFocus();
    });

    it("waits until the field list is beside Add filter to draw it and take the focus, without scrolling", async () => {
      const layout = parkPopovers();
      const { user } = renderSearch();
      const focus = jest.spyOn(HTMLElement.prototype, "focus");
      try {
        const add = button("Add filter");
        await user.click(add);
        await screen.findByRole("dialog", { name: "Add filter" });
        await frames(3);
        expect(screen.queryByRole("option")).not.toBeInTheDocument();
        expect(add).toHaveFocus();

        layout.parked = false;
        const input = await screen.findByPlaceholderText("Find a field");
        await waitFor(() => expect(input).toHaveFocus());
        expect(focus.mock.calls[focus.mock.contexts.indexOf(input)]).toEqual([
          { preventScroll: true },
        ]);
      } finally {
        jest.restoreAllMocks();
      }
    });

    it("closes the field list on a second click of Add filter", async () => {
      const { user } = renderSearch();
      const add = screen.getByRole("button", { name: "Add filter" });
      await user.click(add);
      await user.click(add);
      await waitFor(noEditor);
      expect(filterChips()).toHaveLength(0);
    });

    it("picks a field with the keyboard and moves focus into its editor", async () => {
      const { user } = renderSearch();
      await user.click(screen.getByRole("button", { name: "Add filter" }));
      await waitFor(() =>
        expect(screen.getByPlaceholderText("Find a field")).toHaveFocus(),
      );
      await user.keyboard("addr{Enter}");

      expect(
        screen.getByRole("dialog", { name: "Address filter" }),
      ).toContainElement(document.activeElement as HTMLElement);
      expect(filterChips()).toHaveLength(1);
    });

    it.each([
      ["Done", (user: User) => user.click(button("Done"))],
      ["Escape", (user: User) => user.keyboard("{Escape}")],
      ["a click outside", (user: User) => user.click(document.body)],
      ["Add filter", (user: User) => user.click(button("Add filter"))],
      ["another chip", (user: User) => user.click(filterChips()[0]!)],
    ])("keeps a blank filter in place when left with %s", async (_, leave) => {
      const { user } = renderSearch();
      await addFirstNameFilter(user, "John");
      await addFilter(user, "Address");
      expect(filterChips()[1]).toHaveAccessibleName(
        /^Editing filter Address: blank/,
      );

      await leave(user);

      await waitFor(() =>
        expect(filterChips()[1]).toHaveAccessibleName(
          "Edit filter Address: blank, enter an address",
        ),
      );
      expect(filterChips()).toHaveLength(2);
      await addFilterFromAnywhere(user, "District");
      expect(filterChips()[1]).toHaveAccessibleName(
        expect.stringContaining("Address"),
      );
    });

    it("shows blank, filled and edited chips differently, each with a ×", async () => {
      const { user } = renderSearch();
      await addFirstNameFilter(user, "John");
      await addFilter(user, "Date of Birth");
      await user.click(button("Done"));
      await waitFor(noEditor);
      await addFilter(user, "Address");

      const [filled, blank, editing] = filterChips();
      expect(filled).toHaveAccessibleName("Edit filter Name: First name: John");
      expect(within(filled!).getByText("First name: John")).toHaveClass(
        "font-semibold",
      );
      expect(blank).toHaveAccessibleName(
        "Edit filter Date of Birth: blank, pick a date",
      );
      expect(within(blank!).getByText("pick a date")).toHaveClass(
        "border-dashed",
      );
      expect(editing).toHaveAccessibleName(
        "Editing filter Address: blank, enter an address",
      );
      expect(within(editing!).getByText("enter an address")).not.toHaveClass(
        "border-dashed",
      );
      for (const field of ["Name", "Date of Birth", "Address"]) {
        expect(button(`Remove ${field} filter`)).toBeInTheDocument();
      }
    });

    it("removes a blank filter with its ×, making its field available again", async () => {
      const { user } = renderSearch();
      await addFilter(user, "Address");
      await user.click(button("Remove Address filter"));

      await waitFor(noEditor);
      expect(filterChips()).toHaveLength(0);
      await addFilter(user, "Address");
      expect(filterChips()).toHaveLength(1);
    });

    describe("lists that open by themselves", () => {
      const openLists = () =>
        screen.queryAllByRole("listbox", { name: / options$/ });

      it.each([
        ["Zip Code", "10002"],
        ["Party", "REP"],
      ])("opens the %s list while it is blank", async (field, value) => {
        const { user } = renderSearch();

        await addFilter(user, field);
        await waitFor(() => expect(openLists()).toHaveLength(1));
        await afterCloseFocus();
        expect(openLists()[0]).toContainElement(
          document.activeElement as HTMLElement,
        );
        // Closes the list, then the editor.
        await user.keyboard("{Escape}");
        expect(openLists()).toHaveLength(0);
        await user.keyboard("{Escape}");
        await waitFor(noEditor);

        await user.click(filterChips()[0]!);
        await waitFor(() => expect(openLists()).toHaveLength(1));
        await afterCloseFocus();
        await user.click(screen.getByRole("option", { name: value }));
        expect(filterChips()[0]).toHaveAccessibleName(
          `Editing filter ${field}: ${value}`,
        );
        await user.click(button("Done"));
        await waitFor(noEditor);

        await user.click(filterChips()[0]!);
        await afterCloseFocus();
        expect(filterEditor()).toBeInTheDocument();
        expect(openLists()).toHaveLength(0);
      });

      it("opens the list when switching from another filter's editor", async () => {
        const { user } = renderSearch();
        await addFilter(user, "Party");
        await user.keyboard("{Escape}{Escape}");
        await waitFor(noEditor);
        await addFilter(user, "Name");

        await user.click(filterChips()[0]!);

        await waitFor(() => expect(openLists()).toHaveLength(1));
        await afterCloseFocus();
        expect(openLists()).toHaveLength(1);
      });

      it.each([
        "Voter ID",
        "Address",
        "Name",
        "District",
        "Date of Birth",
        "Additional Criteria",
        "City / Town",
      ])("opens nothing for %s", async (field) => {
        const { user } = renderSearch();
        await addFilter(user, field);
        await afterCloseFocus();
        expect(openLists()).toHaveLength(0);
        expect(screen.queryByRole("grid")).not.toBeInTheDocument();
        expect(filterEditor()).toContainElement(
          document.activeElement as HTMLElement,
        );
      });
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
      expect(filterChips()[0]).toHaveAccessibleName(
        expect.stringContaining("First name: Jane"),
      );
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
      expect(filterChips()[0]).toHaveAccessibleName(
        expect.stringContaining(chip),
      );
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
      expect(filterChips()[0]).toHaveAccessibleName(/Street: Broadway$/);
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
      expect(filterChips()[0]).toHaveAccessibleName(/Street: Broadway$/);
    });

    it("reopens a date of birth filter after another filter was edited", async () => {
      const { user } = renderSearch();
      const editor = await addFilter(user, "Date of Birth");
      await user.click(
        within(editor).getByRole("button", {
          name: "Select date of birth: open calendar",
        }),
      );
      await user.click(
        (await screen.findAllByRole("gridcell", { name: "15" }))[0]!,
      );
      await user.click(screen.getByRole("button", { name: "Done" }));
      await waitFor(noEditor);
      await addFirstNameFilter(user, "John");

      await user.click(
        screen.getByRole("button", { name: /^Edit filter Date of Birth/ }),
      );

      expect(
        within(filterEditor()).getByRole<HTMLInputElement>("textbox", {
          name: "Select date of birth",
        }).value,
      ).toMatch(/^\d\d\/15\/\d{4}$/);
    });

    it("shows a date of birth filter with a mode but no date as blank", async () => {
      const { user, handleSubmit } = renderSearch();
      const editor = await addFilter(user, "Date of Birth");
      await user.click(
        within(editor).getByRole("button", { name: "Select search type" }),
      );
      await user.click(screen.getByRole("option", { name: "Date Range" }));
      await user.click(screen.getByRole("button", { name: "Done" }));

      await waitFor(noEditor);
      expect(filterChips()[0]).toHaveAccessibleName(/Date of Birth: blank/);
      await user.click(searchButton());
      expect(handleSubmit).not.toHaveBeenCalled();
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
      expect(filterChips()[0]).toHaveAccessibleName(
        expect.stringContaining("First name: Jane"),
      );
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
          name: "Edit filter Name: First name: John",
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
        expect(filterChips()[1]).toHaveAccessibleName(
          expect.stringContaining("Voter ID: 12"),
        );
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
        name: "Remove Name filter",
      });
      await user.pointer({ keys: "[MouseLeft>]", target: remove });
      // Not added on mousedown, which could move the × from under the pointer.
      expect(filterChips()[1]).not.toHaveAccessibleName(
        expect.stringContaining("12"),
      );
      await user.pointer({ keys: "[/MouseLeft]", target: remove });

      await waitFor(noEditor);
      expect(filterChips()).toHaveLength(1);
      expect(filterChips()[0]).toHaveAccessibleName(
        expect.stringContaining("Voter ID: 12"),
      );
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
      expect(filterChips()[0]).toHaveAccessibleName(
        expect.stringContaining("First name: John, Last name: Smith"),
      );
    });

    it("doesn't offer a field that already has a filter", async () => {
      const { user } = renderSearch();
      await addFirstNameFilter(user, "John");

      await user.click(screen.getByRole("button", { name: "Add filter" }));
      expect(
        await screen.findByRole("option", { name: "Party" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("option", { name: "Name" }),
      ).not.toBeInTheDocument();
    });

    it("removes a filter with its chip's ×, keeping focus in the builder", async () => {
      const { user } = renderSearch();
      await addFirstNameFilter(user, "John");

      await user.click(
        screen.getByRole("button", {
          name: "Remove Name filter",
        }),
      );

      expect(filterChips()).toHaveLength(0);
      expect(screen.getByRole("button", { name: "Add filter" })).toHaveFocus();
      expect(screen.getByRole("status")).toHaveTextContent(
        "Search criteria cleared. Ready for new search.",
      );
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
        await screen.findByRole("dialog", { name: "Add filter" }),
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
      expect(filterChips()[0]).toHaveAccessibleName(
        expect.stringContaining("First name: Jane"),
      );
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

        await waitFor(() =>
          expect(filterChips()[0]).toHaveAccessibleName(
            expect.stringContaining(chip),
          ),
        );
        expect(input).toHaveValue("");
        expect(handleSubmit).not.toHaveBeenCalled();
      },
    );

    describe("a date of birth typed with a two-digit year", () => {
      const typeDate = async () => {
        const view = renderSearch();
        const editor = await addFilter(view.user, "Date of Birth");
        await view.user.type(
          within(editor).getByRole("textbox", { name: "Select date of birth" }),
          "1/5/80",
        );
        return view;
      };
      const chip = () => filterChips()[0];

      it.each([
        "{Enter}",
        "{Control>}{Enter}{/Control}",
        "{Meta>}{Enter}{/Meta}",
      ])("is in the search that %s runs", async (keys) => {
        const { user, handleSubmit, submittedRows } = await typeDate();
        await user.keyboard(keys);
        await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
        expect(submittedRows()).toEqual([
          expect.objectContaining({
            name: "DOB",
            value: expect.objectContaining({
              singleDate: "1980-01-05",
            }) as unknown,
          }),
        ]);
      });

      it("is in the search when Search is tapped, which blurs and clicks at once", async () => {
        const { handleSubmit, submittedRows } = await typeDate();
        // In one act, so nothing renders between the blur and the click, as in a browser.
        act(() => tap(searchButton()));
        await waitFor(() => expect(handleSubmit).toHaveBeenCalledTimes(1));
        expect(submittedRows()).toEqual([
          expect.objectContaining({
            value: expect.objectContaining({
              singleDate: "1980-01-05",
            }) as unknown,
          }),
        ]);
      });

      it.each([
        ["Enter", (user: User) => user.keyboard("{Enter}")],
        ["Search", (user: User) => user.click(searchButton())],
      ])(
        "holds the search back when %s finds a date it can't read, and shows why",
        async (_, search) => {
          const { user, handleSubmit } = renderSearch();
          await addFirstNameFilter(user, "John");
          const editor = await addFilter(user, "Date of Birth");
          const date = within(editor).getByRole("textbox", {
            name: "Select date of birth",
          });
          await user.type(date, "2/30/1980");
          await search(user);

          await waitFor(() =>
            expect(date).toHaveAccessibleDescription(
              "Enter the date as MM/DD/YYYY.",
            ),
          );
          await waitFor(() => expect(date).toHaveFocus());
          await act(() => new Promise((done) => setTimeout(done, 150)));
          expect(handleSubmit).not.toHaveBeenCalled();
          expect(filterEditor()).toBeInTheDocument();
        },
      );

      it.each([
        ["Done", (user: User) => user.click(button("Done"))],
        ["Escape", (user: User) => user.keyboard("{Escape}")],
        ["a click outside", (user: User) => user.click(document.body)],
        ["Add filter", (user: User) => user.click(button("Add filter"))],
        ["another chip", (user: User) => user.click(filterChips()[0]!)],
        [
          "removing another filter",
          (user: User) => user.click(button("Remove Name filter")),
        ],
        [
          "← Simple search",
          (user: User) => user.click(button("← Simple search")),
        ],
      ])(
        "keeps the editor open when %s would drop a date it can't read",
        async (_, leave) => {
          const onModeChange = jest.fn();
          const { user } = renderSearch({ onModeChange });
          await addFirstNameFilter(user, "John");
          const editor = await addFilter(user, "Date of Birth");
          const date = within(editor).getByRole("textbox", {
            name: "Select date of birth",
          });
          await user.type(date, "2/30/1980");
          await leave(user);
          await afterCloseFocus();
          expect(onModeChange).not.toHaveBeenCalled();
          expect(filterChips()).toHaveLength(2);
          expect(date).toBeInTheDocument();
          expect(date).toHaveAccessibleDescription(
            "Enter the date as MM/DD/YYYY.",
          );

          await user.clear(date);
          await user.click(button("Done"));
          await waitFor(noEditor);
          await waitFor(() => expect(filterChips()[1]).toHaveFocus());
        },
      );

      it("lets a filter be removed while its own date can't be read", async () => {
        const { user } = renderSearch();
        await addFirstNameFilter(user, "John");
        const editor = await addFilter(user, "Date of Birth");
        await user.type(
          within(editor).getByRole("textbox", { name: "Select date of birth" }),
          "2/30/1980",
        );
        await user.click(button("Remove Date of Birth filter"));
        await waitFor(noEditor);
        expect(filterChips()).toHaveLength(1);
      });

      it.each([
        ["Escape", (user: User) => user.keyboard("{Escape}")],
        ["Done", (user: User) => user.click(button("Done"))],
      ])("is kept when %s closes the editor", async (_, leave) => {
        const { user } = await typeDate();
        await leave(user);
        await waitFor(noEditor);
        expect(chip()).toHaveAccessibleName(/1980/);
      });
    });

    it("searches nothing when there are no filters", async () => {
      const { user, handleSubmit } = renderSearch();
      await user.click(searchButton());
      expect(handleSubmit).toHaveBeenCalledWith([]);
    });

    it("searches the filled filters and names the blanks it left out", async () => {
      const onBlankNoteChange = jest.fn();
      const onCriteriaChange = jest.fn();
      const { user, submittedRows } = renderSearch({
        onBlankNoteChange,
        onCriteriaChange,
      });
      await addFirstNameFilter(user, "John");
      await addFilter(user, "Address");
      await addFilter(user, "Date of Birth");
      // Adding blank filters doesn't change what would be searched.
      expect(onCriteriaChange).toHaveBeenLastCalledWith(["First name: John"]);
      expect(onBlankNoteChange).toHaveBeenLastCalledWith("");

      await user.click(searchButton());

      expect(submittedRows().map((row) => row.name)).toEqual(["name"]);
      expect(onBlankNoteChange).toHaveBeenLastCalledWith(
        "Left out address and date of birth, still blank.",
      );
      expect(filterChips()).toHaveLength(3);

      await user.click(button("Remove Address filter"));
      expect(onBlankNoteChange).toHaveBeenLastCalledWith(
        "Left out date of birth, still blank.",
      );
      await user.click(button("Remove Name filter"));
      expect(onBlankNoteChange).toHaveBeenLastCalledWith("");
    });

    it("runs nothing with only blank filters, says so, and opens no editor", async () => {
      const onBlankNoteChange = jest.fn();
      const { user, handleSubmit } = renderSearch({ onBlankNoteChange });
      await addFilter(user, "Address");
      await addFilter(user, "Name");

      await user.click(searchButton());

      expect(onBlankNoteChange).toHaveBeenLastCalledWith(
        "Nothing was searched: address and name are still blank.",
      );
      expect(handleSubmit).not.toHaveBeenCalled();
      await waitFor(noEditor);
      expect(searchButton()).toHaveFocus();

      await user.click(filterChips()[1]!);
      await user.type(
        screen.getByPlaceholderText("Enter First Name(s)"),
        "John{Enter}",
      );
      expect(onBlankNoteChange).toHaveBeenLastCalledWith("");
    });

    it("drops the note in simple search, and shows it again on the way back", async () => {
      const onBlankNoteChange = jest.fn();
      const { user, props, rerender } = renderSearch({ onBlankNoteChange });
      await addFilter(user, "Address");
      await user.click(searchButton());
      const note = "Nothing was searched: address is still blank.";
      expect(onBlankNoteChange).toHaveBeenLastCalledWith(note);

      rerender(<VoterRecordSearch {...props} mode="simple" />);
      expect(onBlankNoteChange).toHaveBeenLastCalledWith("");
      rerender(<VoterRecordSearch {...props} mode="advanced" />);
      expect(onBlankNoteChange).toHaveBeenLastCalledWith(note);
    });

    it.each(["Control", "Meta"])(
      "%s+Enter in an open list searches without picking the highlighted item",
      async (key) => {
        const onBlankNoteChange = jest.fn();
        const { user, handleSubmit } = renderSearch({ onBlankNoteChange });
        await user.click(button("Add filter"));
        await waitFor(() =>
          expect(screen.getByPlaceholderText("Find a field")).toHaveFocus(),
        );
        await user.keyboard(`{${key}>}{Enter}{/${key}}`);
        await waitFor(noEditor);
        expect(filterChips()).toHaveLength(0);
        handleSubmit.mockClear();

        await addFilter(user, "Party");
        await screen.findByRole("listbox", { name: / options$/ });
        await afterCloseFocus();
        await user.keyboard(`{${key}>}{Enter}{/${key}}`);

        await waitFor(() =>
          expect(onBlankNoteChange).toHaveBeenLastCalledWith(
            "Nothing was searched: party is still blank.",
          ),
        );
        expect(filterChips()[0]).toHaveAccessibleName(/Party: blank/);
        expect(handleSubmit).not.toHaveBeenCalled();
      },
    );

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

    it("stays open when a tap outside would drop a date it can't read, then gives the focus back", async () => {
      const { user } = renderSearch();
      const sheet = await addFilter(user, "Date of Birth");
      const date = within(sheet).getByRole("textbox", {
        name: "Select date of birth",
      });
      await user.type(date, "2/30/1980");
      await user.click(sheet.previousElementSibling!);
      await afterCloseFocus();
      expect(date).toHaveAccessibleDescription("Enter the date as MM/DD/YYYY.");

      await user.clear(date);
      await user.click(button("Done"));
      await waitFor(noEditor);
      await waitFor(() => expect(filterChips()[0]).toHaveFocus());
    });

    it("edits in a titled bottom sheet that a click outside closes", async () => {
      const { user } = renderSearch();

      await user.click(screen.getByRole("button", { name: "Add filter" }));
      const sheet = filterEditor();
      expect(
        within(sheet).getByRole("heading", { name: "Add filter" }),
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

    it("shows the fields without focusing the search box, which would open the keyboard", async () => {
      const { user } = renderSearch();

      await user.click(screen.getByRole("button", { name: "Add filter" }));
      expect(filterEditor()).toHaveFocus();

      await user.tab();
      expect(screen.getByPlaceholderText("Find a field")).toHaveFocus();
    });

    describe("with an on-screen keyboard", () => {
      const original = Object.getOwnPropertyDescriptor(
        window,
        "visualViewport",
      );
      let viewport: EventTarget & {
        height: number;
        offsetTop: number;
        scale: number;
      };
      const full = window.innerHeight;
      const change = (
        type: "resize" | "scroll",
        to: Partial<typeof viewport>,
      ) =>
        act(() => {
          Object.assign(viewport, to);
          viewport.dispatchEvent(new Event(type));
        });
      const openSheet = async () => {
        const { user } = renderSearch();
        await user.click(screen.getByRole("button", { name: "Add filter" }));
        const backdrop = document.querySelector<HTMLElement>(
          'div[aria-hidden="true"].fixed.inset-0',
        )!;
        // jsdom has no layout, so every element measures 0.
        backdrop.getBoundingClientRect = () => new DOMRect(0, 0, 390, full);
        return filterEditor();
      };

      beforeEach(() => {
        viewport = Object.assign(new EventTarget(), {
          height: full,
          offsetTop: 0,
          scale: 1,
        });
        Object.defineProperty(window, "visualViewport", {
          configurable: true,
          value: viewport,
        });
      });
      afterEach(() => {
        window.innerHeight = full;
        if (original) {
          Object.defineProperty(window, "visualViewport", original);
        } else {
          Reflect.deleteProperty(window, "visualViewport");
        }
      });

      it("keeps the sheet above the keyboard, and puts it back when it closes", async () => {
        const sheet = await openSheet();
        expect(sheet.style.bottom).toBe("");

        change("resize", { height: full - 350 });
        expect(sheet).toHaveStyle({
          bottom: "350px",
          maxHeight: `${full - 358}px`,
        });

        // The browser scrolled the visible part down to show the input.
        change("scroll", { offsetTop: 50 });
        expect(sheet).toHaveStyle({ bottom: "300px" });

        change("resize", { height: full, offsetTop: 0 });
        expect(sheet.style.bottom).toBe("");
      });

      it("leaves the sheet alone when the page is only pinch-zoomed", async () => {
        const sheet = await openSheet();
        change("resize", { height: full / 2, scale: 2 });
        expect(sheet.style.bottom).toBe("");
      });

      it("clears the keyboard when iOS Safari zooms in on the focused input", async () => {
        const sheet = await openSheet();
        // The zoom shrinks innerHeight, but not what the sheet's position is measured from.
        window.innerHeight = full / 1.25;
        change("resize", { height: (full - 350) / 1.25, scale: 1.25 });
        expect(sheet).toHaveStyle({
          bottom: `${Math.round(full - (full - 350) / 1.25)}px`,
        });
      });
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
