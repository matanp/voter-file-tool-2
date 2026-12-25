import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ComboboxDropdown } from "~/components/ui/ComboBox";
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
const trigger = () => screen.getByRole("combobox", { name: "Town" });
const clearButton = () => screen.queryByRole("button", { name: "Clear town" });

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
    await user.click(trigger());
    await user.keyboard("roch");
    expect(optionNames()).toEqual(["ROCHESTER", "EAST ROCHESTER"]);
  });

  it.each([
    ["west hen", ["WEST  HENRIETTA (W HENRIETTA)"]],
    ["w hen", ["WEST  HENRIETTA (W HENRIETTA)"]],
    ["(w", ["WEST  HENRIETTA (W HENRIETTA)"]],
    ["ochester", []],
    [" ", towns.map((town) => town.label)],
  ])("searching %j lists %j", async (search, expected) => {
    const { user } = setup();
    await user.click(trigger());
    await user.keyboard(search);
    expect(optionNames()).toEqual(expected);
    expect(screen.queryAllByText("No options found")).toHaveLength(
      expected.length === 0 ? 1 : 0,
    );
  });

  it("goes back to the original order when the search is cleared", async () => {
    const { user } = setup();
    await user.click(trigger());
    await user.keyboard("roch{Backspace>4/}");
    expect(optionNames()).toEqual(towns.map((town) => town.label));
  });

  it("picks the first match with Enter, and closes", async () => {
    const { onSelect, user } = setup();
    await user.click(trigger());
    await user.keyboard("roch{Enter}");
    expect(onSelect).toHaveBeenCalledWith("ROCHESTER");
    await waitFor(() => expect(optionNames()).toEqual([]));

    await user.click(trigger());
    expect(optionNames()).toHaveLength(towns.length);
  });

  it("keeps the chosen item when it is picked again, and closes", async () => {
    const { onSelect, user } = setup({ initialValue: "GREECE" });
    await user.click(trigger());
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    await waitFor(() => expect(optionNames()).toEqual([]));
    expect(trigger()).toHaveTextContent("GREECE");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("clears with a Clear button that shows only beside a value", async () => {
    const { onSelect, user } = setup({ clearLabel: "Clear town" });
    expect(clearButton()).not.toBeInTheDocument();
    await user.click(trigger());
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

  it("doesn't cut the value where there is no Clear button", () => {
    setup({ initialValue: "EAST ROCHESTER" });
    expect(screen.getByText("EAST ROCHESTER")).not.toHaveClass("truncate");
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
    await user.click(trigger());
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
    await user.click(trigger());
    await user.keyboard("gre{Enter}bri{Enter}roch{ArrowDown}{Enter}");
    expect(onSelect).toHaveBeenLastCalledWith([
      "GREECE",
      "BRIGHTON",
      "EAST ROCHESTER",
    ]);
  });

  it("keeps the focus in the search box after a click, so the next search can be typed", async () => {
    const { user } = setup();
    await user.click(trigger());
    await user.keyboard("gre");
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    await user.keyboard("bri");
    expect(optionNames()).toEqual(["BRIGHTON"]);
  });

  it("still removes a chosen town when it is picked again", async () => {
    const { onSelect, user } = setup();
    await user.click(trigger());
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    expect(onSelect).toHaveBeenLastCalledWith([]);
  });

  const badge = (name: string) =>
    screen.queryByRole("button", { name: `Remove ${name}`, hidden: true });

  it("adds the badges only once the list closes, so the list doesn't move between picks", async () => {
    const { user } = setup();
    await user.click(trigger());
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    await user.click(screen.getByRole("option", { name: "BRIGHTON" }));
    expect(trigger()).toHaveTextContent("GREECE, BRIGHTON");
    expect(badge("GREECE")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(badge("GREECE")).toBeInTheDocument();
    expect(badge("BRIGHTON")).toBeInTheDocument();
  });

  it("holds the badges back when the list starts open too", async () => {
    const { user } = setup({ defaultOpen: true });
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    expect(badge("GREECE")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(badge("GREECE")).toBeInTheDocument();
  });

  it("keeps the badges it opened with until the list closes", async () => {
    const { user } = setup();
    await user.click(trigger());
    await user.keyboard("gre{Enter}{Escape}");
    expect(badge("GREECE")).toBeInTheDocument();

    await user.click(trigger());
    await user.click(screen.getByRole("option", { name: "GREECE" }));
    expect(badge("GREECE")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(badge("GREECE")).not.toBeInTheDocument();
  });

  it("waits for the mouse button before showing badges, so what it's on doesn't move", async () => {
    const { user } = setup();
    await user.click(trigger());
    await user.click(screen.getByRole("option", { name: "GREECE" }));

    await user.pointer({ keys: "[MouseLeft>]", target: document.body });
    await waitFor(() => expect(optionNames()).toEqual([]));
    expect(badge("GREECE")).not.toBeInTheDocument();
    await user.pointer({ keys: "[/MouseLeft]", target: document.body });
    await waitFor(() => expect(badge("GREECE")).toBeInTheDocument());
  });
});
