import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ComboboxDropdown } from "~/components/ui/ComboBox";
import { animatePopovers } from "~/__tests__/utils/parkPopovers";
import { MultiSelectCombobox } from "~/components/ui/MultiSelectCombobox";

const towns = [
  "BRIGHTON",
  "EAST ROCHESTER",
  "GREECE",
  "ROCHESTER",
  "WEST  HENRIETTA (W HENRIETTA)",
].map((label) => ({ label, value: label }));

const optionNames = () =>
  screen.queryAllByRole("option").map((option) => option.textContent);
/** By text: a label with bold parts gets spaces around them in jsdom's accessible name. */
const option = (name: string) =>
  screen.getAllByRole("option").find((o) => o.textContent === name)!;
const trigger = () => screen.getByRole("combobox", { name: "Town" });
const clearButton = () => screen.queryByRole("button", { name: "Clear town" });

/** Opens the list and waits for the search box, which takes the focus once the list is in place. */
async function openList(user: ReturnType<typeof userEvent.setup>) {
  await user.click(trigger());
  await waitFor(() =>
    expect(screen.getByPlaceholderText(/^Search/)).toHaveFocus(),
  );
}

describe("ComboboxDropdown", () => {
  function setup(props: { initialValue?: string; clearLabel?: string } = {}) {
    const onSelect = jest.fn();
    render(
      <ComboboxDropdown
        items={towns}
        displayLabel="Select town"
        ariaLabel="Town"
        onSelect={onSelect}
        {...props}
      />,
    );
    return { onSelect, user: userEvent.setup() };
  }

  it("matches the start of any word, labels that start with the search first", async () => {
    const { user } = setup();
    await openList(user);
    await user.keyboard("roch");
    expect(optionNames()).toEqual(["ROCHESTER", "EAST ROCHESTER"]);
  });

  it("shows the matched parts of each label in bold", async () => {
    const { user } = setup();
    await openList(user);
    await user.keyboard("roc ea");
    expect(
      [...option("EAST ROCHESTER").querySelectorAll("b")].map(
        (b) => b.textContent,
      ),
    ).toEqual(["EA", "ROC"]);
  });

  it.each([
    ["west hen", ["WEST  HENRIETTA (W HENRIETTA)"]],
    ["w hen", ["WEST  HENRIETTA (W HENRIETTA)"]],
    ["(w", ["WEST  HENRIETTA (W HENRIETTA)"]],
    ["e roc", ["EAST ROCHESTER"]],
    ["henrietta west", ["WEST  HENRIETTA (W HENRIETTA)"]],
    ["ochester", []],
    [" ", towns.map((town) => town.label)],
  ])("searching %j lists %j", async (search, expected) => {
    const { user } = setup();
    await openList(user);
    await user.keyboard(search);
    expect(optionNames()).toEqual(expected);
    expect(screen.queryAllByText("No options found")).toHaveLength(
      expected.length === 0 ? 1 : 0,
    );
  });

  it("goes back to the original order when the search is cleared", async () => {
    const { user } = setup();
    await openList(user);
    await user.keyboard("roch{Backspace>4/}");
    expect(optionNames()).toEqual(towns.map((town) => town.label));
  });

  it("picks the first match with Enter, and closes", async () => {
    const { onSelect, user } = setup();
    await openList(user);
    await user.keyboard("roch{Enter}");
    expect(onSelect).toHaveBeenCalledWith("ROCHESTER");
    await waitFor(() => expect(optionNames()).toEqual([]));

    await openList(user);
    expect(optionNames()).toHaveLength(towns.length);
  });

  it("keeps the chosen item when it is picked again, and closes", async () => {
    const { onSelect, user } = setup({ initialValue: "GREECE" });
    await openList(user);
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    await waitFor(() => expect(optionNames()).toEqual([]));
    expect(trigger()).toHaveTextContent("GREECE");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("clears with a Clear button that shows only beside a value", async () => {
    const { onSelect, user } = setup({ clearLabel: "Clear town" });
    expect(clearButton()).not.toBeInTheDocument();
    await openList(user);
    await user.click(screen.getByRole("option", { name: "GREECE" }));

    const clear = screen.getByRole("button", { name: "Clear town" });
    expect(clear).toHaveTextContent("Clear");
    await user.click(clear);
    expect(onSelect).toHaveBeenLastCalledWith("");
    expect(trigger()).toHaveTextContent("Select town");
    expect(trigger()).toHaveFocus();
    expect(clearButton()).not.toBeInTheDocument();
  });

  it("cuts a long value short beside a Clear button, with the whole value on hover", () => {
    setup({ initialValue: "EAST ROCHESTER", clearLabel: "Clear town" });
    expect(screen.getByTitle("EAST ROCHESTER")).toHaveClass("truncate");
  });

  it("cuts a long value short without a Clear button too", () => {
    setup({ initialValue: "EAST ROCHESTER" });
    expect(screen.getByTitle("EAST ROCHESTER")).toHaveClass("truncate");
  });

  it("has no Clear where the field can't be empty", () => {
    setup({ initialValue: "GREECE" });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("MultiSelectCombobox", () => {
  function setup(props: { defaultOpen?: boolean } = {}) {
    const onSelect = jest.fn();
    function TownFilter() {
      const [value, setValue] = React.useState<string[]>([]);
      return (
        <MultiSelectCombobox
          items={towns}
          initialValues={value}
          displayLabel="Towns"
          ariaLabel="Town"
          onSelect={(next) => {
            setValue(next);
            onSelect(next);
          }}
          {...props}
        />
      );
    }
    render(<TownFilter />);
    return { onSelect, user: userEvent.setup() };
  }

  it("takes three towns in one opening by mouse", async () => {
    const { onSelect, user } = setup();
    await openList(user);
    for (const name of ["GREECE", "BRIGHTON", "ROCHESTER"]) {
      await user.click(screen.getByRole("option", { name }));
    }
    expect(onSelect).toHaveBeenLastCalledWith([
      "GREECE",
      "BRIGHTON",
      "ROCHESTER",
    ]);
    expect(optionNames()).toHaveLength(towns.length);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(optionNames()).toEqual([]));
  });

  it("takes three towns in one opening by keyboard, each search replacing the last", async () => {
    const { onSelect, user } = setup();
    await openList(user);
    await user.keyboard("gre{Enter}bri{Enter}roch{ArrowDown}{Enter}");
    expect(onSelect).toHaveBeenLastCalledWith([
      "GREECE",
      "BRIGHTON",
      "EAST ROCHESTER",
    ]);
  });

  it("keeps the focus in the search box after a click, so the next search can be typed", async () => {
    const { user } = setup();
    await openList(user);
    await user.keyboard("gre");
    await user.click(option("GREECE"));
    await user.keyboard("bri");
    expect(optionNames()).toEqual(["BRIGHTON"]);
  });

  it("still removes a chosen town when it is picked again", async () => {
    const { onSelect, user } = setup();
    await openList(user);
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    expect(onSelect).toHaveBeenLastCalledWith([]);
  });

  const badge = (name: string) =>
    screen.queryByRole("button", { name: `Remove ${name}`, hidden: true });

  it("adds the badges only once the list closes, so the list doesn't move between picks", async () => {
    const { user } = setup();
    await openList(user);
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    await user.click(screen.getByRole("option", { name: "BRIGHTON" }));
    expect(trigger()).toHaveTextContent("2 chosen");
    expect(badge("GREECE")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(badge("GREECE")).toBeInTheDocument();
    expect(badge("BRIGHTON")).toBeInTheDocument();
  });

  it("holds the badges back when the list starts open too", async () => {
    const { user } = setup({ defaultOpen: true });
    await user.click(await screen.findByRole("option", { name: "GREECE" }));
    expect(badge("GREECE")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(badge("GREECE")).toBeInTheDocument();
  });

  it("keeps the badges it opened with until the list closes", async () => {
    const { user } = setup();
    await openList(user);
    await user.keyboard("gre{Enter}{Escape}");
    expect(badge("GREECE")).toBeInTheDocument();

    await openList(user);
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    expect(badge("GREECE")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(badge("GREECE")).not.toBeInTheDocument();
  });

  it("waits for the mouse button before showing badges, so what it's on doesn't move", async () => {
    const { user } = setup();
    await openList(user);
    await user.click(screen.getByRole("option", { name: "GREECE" }));

    await user.pointer({ keys: "[MouseLeft>]", target: document.body });
    await waitFor(() => expect(optionNames()).toEqual([]));
    expect(badge("GREECE")).not.toBeInTheDocument();
    await user.pointer({ keys: "[/MouseLeft]", target: document.body });
    await waitFor(() => expect(badge("GREECE")).toBeInTheDocument());
  });
});

describe("where the list goes", () => {
  type Box = { top: number; bottom: number };
  const rect = ({ top, bottom }: Box) =>
    ({
      top,
      bottom,
      left: 0,
      right: 200,
      width: 200,
      height: bottom - top,
      x: 0,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;

  /** The field at `field`; the list parked far above the screen while `layout.parked`, then at `placed`. */
  function mockLayout(field: Box, placed: Box) {
    const layout = { parked: false };
    jest
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        if (
          this.getAttribute("role") === "combobox" &&
          this.tagName === "BUTTON"
        )
          return rect(field);
        if (
          this.getAttribute("role") === "listbox" &&
          this.hasAttribute("data-side")
        )
          return layout.parked
            ? rect({ top: -900, bottom: -600 })
            : rect(placed);
        return rect({ top: 0, bottom: 0 });
      });
    return layout;
  }

  afterEach(() => jest.restoreAllMocks());

  function renderTowns() {
    render(
      <ComboboxDropdown
        items={towns}
        displayLabel="Select town"
        ariaLabel="Town"
        onSelect={jest.fn()}
      />,
    );
    return userEvent.setup();
  }

  it("waits until the list is beside its field to draw it and take the focus, without scrolling", async () => {
    const layout = mockLayout(
      { top: 100, bottom: 140 },
      { top: 144, bottom: 400 },
    );
    layout.parked = true;
    const user = renderTowns();
    // After userEvent.setup(), which redefines focus; spied before, it can't be restored.
    const focus = jest.spyOn(HTMLElement.prototype, "focus");
    await user.click(trigger());
    for (let frame = 0; frame < 3; frame++)
      await act(() => new Promise((done) => requestAnimationFrame(done)));
    expect(screen.queryByPlaceholderText(/^Search/)).not.toBeInTheDocument();
    expect(trigger()).toHaveFocus();

    layout.parked = false;
    await waitFor(() =>
      expect(screen.getByPlaceholderText(/^Search/)).toHaveFocus(),
    );
    const input = screen.getByPlaceholderText(/^Search/);
    expect(focus.mock.contexts).toContain(input);
    const call = focus.mock.calls[focus.mock.contexts.indexOf(input)];
    expect(call?.[0]).toEqual({ preventScroll: true });
  });

  it("draws the list when it opens again before its closing animation has ended", async () => {
    animatePopovers();
    const user = renderTowns();
    await openList(user);

    await user.click(trigger());
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector("[data-side]")).toBeInTheDocument();
    // The list fades out, not an empty box.
    expect(document.querySelectorAll("[cmdk-item]")).toHaveLength(towns.length);
    await user.click(trigger());

    await waitFor(() =>
      expect(screen.getByPlaceholderText(/^Search/)).toHaveFocus(),
    );
    expect(optionNames()).toHaveLength(towns.length);
  });

  it("moves out from under a keyboard that opens, and back when it closes", async () => {
    mockLayout({ top: 400, bottom: 440 }, { top: 444, bottom: 700 });
    const original = Object.getOwnPropertyDescriptor(window, "visualViewport");
    const viewport = Object.assign(new EventTarget(), {
      height: window.innerHeight,
      offsetTop: 0,
      scale: 1,
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    });
    try {
      const user = renderTowns();
      await openList(user);
      const side = () =>
        screen.getByRole("listbox", { name: "Select town options" }).dataset
          .side;
      const resize = (to: Partial<typeof viewport>) =>
        act(() => {
          Object.assign(viewport, to);
          viewport.dispatchEvent(new Event("resize"));
        });
      expect(side()).toBe("bottom");

      // Pinch zoom shrinks the visual viewport too, and covers nothing.
      resize({ height: window.innerHeight / 2, scale: 2 });
      // Long enough for a wrong side to reach the popover.
      await act(() => new Promise((done) => setTimeout(done, 50)));
      expect(side()).toBe("bottom");

      resize({ height: window.innerHeight - 300, scale: 1 });
      await waitFor(() => expect(side()).toBe("top"));
      resize({ height: window.innerHeight });
      await waitFor(() => expect(side()).toBe("bottom"));

      const scroll = jest.spyOn(Element.prototype, "scrollIntoView");
      resize({ height: 500 });
      expect(scroll.mock.contexts).not.toContain(trigger());
      // The field itself is under this one.
      resize({ height: 420 });
      expect(scroll.mock.contexts).toContain(trigger());
    } finally {
      if (original) Object.defineProperty(window, "visualViewport", original);
      else Reflect.deleteProperty(window, "visualViewport");
    }
  });

  it("makes room for items that load while the list is open", async () => {
    mockLayout({ top: 100, bottom: 140 }, { top: 144, bottom: 400 });
    const list = (items: typeof towns) => (
      <ComboboxDropdown
        items={items}
        displayLabel="Select town"
        ariaLabel="Town"
        onSelect={jest.fn()}
      />
    );
    const { rerender } = render(list([]));
    await openList(userEvent.setup());
    rerender(list(towns));
    expect(
      document.querySelector<HTMLElement>("[cmdk-list]")!.style.height,
    ).toBe(`${towns.length * 32 + 8}px`);
  });

  it("keeps the side and height it opened with while the results change", async () => {
    // Little room below a field near the bottom of the window, so the list opens above.
    mockLayout({ top: 700, bottom: 740 }, { top: 400, bottom: 696 });
    const user = renderTowns();
    await user.click(trigger());
    await waitFor(() =>
      expect(screen.getByPlaceholderText(/^Search/)).toHaveFocus(),
    );
    const list = () =>
      document.querySelector<HTMLElement>("[cmdk-list]")!.style.height;
    const side = () =>
      screen.getByRole("listbox", { name: "Select town options" }).dataset.side;
    expect(side()).toBe("top");
    const height = list();
    expect(height).toBe(`${towns.length * 32 + 8}px`);

    await user.keyboard("roc");
    expect(optionNames()).toHaveLength(2);
    expect(side()).toBe("top");
    expect(list()).toBe(height);
  });
});
