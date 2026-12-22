/**
 * The list, chip, menu and drawer primitives promoted from the committees
 * workspace: the parts with behaviour (selection, collapse, toggles, focus).
 */
import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";

import { PageHeader } from "~/components/layout/PageHeader";
import {
  ActionDrawer,
  ActionDrawerBody,
  ActionDrawerFooter,
  ActionDrawerStepHeading,
} from "~/components/ui/action-drawer";
import { ChipGroup, FilterChip } from "~/components/ui/filter-chip";
import {
  GroupedList,
  ListRow,
  type ListGroup,
} from "~/components/ui/grouped-list";
import { RowActionMenu } from "~/components/ui/row-action-menu";

type Item = { id: number; name: string };

const GROUPS: ListGroup<Item>[] = [
  {
    key: "NORTH TOWN",
    label: "North Town",
    meta: "2 items",
    items: [
      { id: 1, name: "One" },
      { id: 2, name: "Two" },
    ],
  },
  { key: "SOUTH", label: "South", items: [{ id: 3, name: "Three" }] },
];

function List({
  selectedId,
  onSelect,
}: {
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  return (
    <GroupedList
      idPrefix="test-list"
      groups={GROUPS}
      getItemKey={(item) => item.id}
      renderItem={(item) => (
        <ListRow
          selected={item.id === selectedId}
          onClick={() => onSelect(item.id)}
        >
          {item.name}
        </ListRow>
      )}
    />
  );
}

describe("GroupedList and ListRow", () => {
  it("renders each group as a labelled section with its meta", () => {
    render(<List selectedId={null} onSelect={jest.fn()} />);
    const north = screen.getByRole("region", { name: "North Town" });
    expect(within(north).getAllByRole("listitem")).toHaveLength(2);
    expect(within(north).getByText("2 items")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "South" })).toBeInTheDocument();
  });

  it("collapses and expands one group from its header", async () => {
    const user = userEvent.setup();
    render(<List selectedId={null} onSelect={jest.fn()} />);
    const header = screen.getByRole("button", { name: /North Town/ });
    expect(header).toHaveAttribute("aria-expanded", "true");
    expect(header).toHaveAttribute("aria-controls", "test-list-NORTH-TOWN");

    await user.click(header);
    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("button", { name: "One" }),
    ).not.toBeInTheDocument();
    // The other group stays open.
    expect(screen.getByRole("button", { name: "Three" })).toBeInTheDocument();

    await user.click(header);
    expect(header).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "One" })).toBeInTheDocument();
  });

  it("marks only the selected row current and reports clicks", async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    render(<List selectedId={2} onSelect={onSelect} />);
    expect(screen.getByRole("button", { name: "Two" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(screen.getByRole("button", { name: "One" })).not.toHaveAttribute(
      "aria-current",
    );

    await user.click(screen.getByRole("button", { name: "Three" }));
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  it("puts meta in the row and can drop the mobile chevron", () => {
    const { container } = render(
      <>
        <ListRow meta={<span>2 pending</span>}>With meta</ListRow>
        <ListRow mobileChevron={false}>Bare</ListRow>
      </>,
    );
    expect(
      within(screen.getByRole("button", { name: /With meta/ })).getByText(
        "2 pending",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bare" }).children).toHaveLength(
      0,
    );
    expect(container.querySelectorAll("svg")).toHaveLength(1);
  });
});

describe("FilterChip and ChipGroup", () => {
  it("reports the toggled state and exposes it as aria-pressed", async () => {
    const user = userEvent.setup();
    const onPressedChange = jest.fn();
    const { rerender } = render(
      <FilterChip pressed={false} onPressedChange={onPressedChange}>
        Pending
      </FilterChip>,
    );
    const chip = screen.getByRole("button", { name: "Pending" });
    expect(chip).toHaveAttribute("aria-pressed", "false");
    await user.click(chip);
    expect(onPressedChange).toHaveBeenLastCalledWith(true);

    rerender(
      <FilterChip pressed onPressedChange={onPressedChange}>
        Pending
      </FilterChip>,
    );
    expect(chip).toHaveAttribute("aria-pressed", "true");
    await user.click(chip);
    expect(onPressedChange).toHaveBeenLastCalledWith(false);
  });

  it("is a named group only when labelled", () => {
    const { rerender } = render(<ChipGroup aria-label="Quick filters" />);
    expect(
      screen.getByRole("group", { name: "Quick filters" }),
    ).toBeInTheDocument();
    rerender(<ChipGroup />);
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });
});

describe("RowActionMenu", () => {
  it("hands the trigger to the chosen item so focus can return there", async () => {
    const user = userEvent.setup();
    const onRemove = jest.fn();
    render(
      <RowActionMenu
        label="Actions for seat 2"
        data-row-action="seat-2"
        items={[
          { key: "view", label: "View", onSelect: jest.fn() },
          { key: "remove", label: "Remove", onSelect: onRemove },
        ]}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Actions for seat 2" });
    expect(trigger).toHaveAttribute("data-row-action", "seat-2");

    await user.click(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    expect(onRemove).toHaveBeenCalledWith(trigger);
    expect(trigger).toHaveFocus();
  });

  it("draws plain items with no icon, separator or red", async () => {
    render(
      <RowActionMenu
        label="Actions for seat 2"
        items={[
          { key: "view", label: "View", onSelect: jest.fn() },
          { key: "remove", label: "Remove member", onSelect: jest.fn() },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button"));
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
    for (const item of screen.getAllByRole("menuitem")) {
      expect(item.querySelector("svg")).toBeNull();
      expect(item).not.toHaveClass("text-danger-fg");
    }
  });

  it("keeps a destructive item red on focus", async () => {
    render(
      <RowActionMenu
        label="Actions"
        items={[
          {
            key: "delete",
            label: "Delete",
            destructive: true,
            onSelect: jest.fn(),
          },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button"));
    const item = screen.getByRole("menuitem", { name: "Delete" });
    expect(item).toHaveClass("text-danger-fg", "focus:text-danger-fg");
    expect(item).not.toHaveClass("focus:text-slate-900");
  });
});

describe("PageHeader compact", () => {
  it("joins the stats with a middle dot, skipping empty parts", () => {
    render(
      <PageHeader
        variant="compact"
        title="Committees"
        stats={["2026–2028", "12 committees", false, null, "3 pending"]}
        actions={<button type="button">Generate report</button>}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Committees" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("2026–2028 · 12 committees · 3 pending"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Generate report" }),
    ).toBeInTheDocument();
  });

  it("keeps a live stat region even before the counts arrive", () => {
    const { container } = render(
      <PageHeader variant="compact" title="Committees" stats={[]} liveStats />,
    );
    expect(container.querySelector('[aria-live="polite"]')).toBeInTheDocument();
  });
});

describe("ActionDrawerStepHeading", () => {
  it("takes focus on mount only when asked", () => {
    const { rerender } = render(
      <ActionDrawerStepHeading
        step={1}
        total={3}
        title="Find candidate"
        focusOnMount={false}
      />,
    );
    expect(screen.getByRole("heading", { level: 3 })).not.toHaveFocus();
    rerender(
      <ActionDrawerStepHeading
        key="next"
        step={2}
        total={3}
        title="Review"
        focusOnMount
      />,
    );
    expect(
      screen.getByRole("heading", { level: 3, name: /Step 2 of 3\s*Review/ }),
    ).toHaveFocus();
  });
});

describe("ActionDrawer", () => {
  it("shows the title bar and content when open, and closes on Escape", async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    render(
      <ActionDrawer
        open
        onClose={onClose}
        title="Add member"
        description="ED 2"
      >
        <ActionDrawerBody>body text</ActionDrawerBody>
        <ActionDrawerFooter>
          <button type="button">Next</button>
        </ActionDrawerFooter>
      </ActionDrawer>,
    );
    const dialog = screen.getByRole("dialog", { name: "Add member" });
    expect(within(dialog).getByText("ED 2")).toBeInTheDocument();
    expect(within(dialog).getByText("body text")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Next" }),
    ).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders its content without a title bar when the title is null", () => {
    render(
      <ActionDrawer open onClose={jest.fn()} title={null}>
        <ActionDrawerBody>body text</ActionDrawerBody>
      </ActionDrawer>,
    );
    expect(screen.getByText("body text")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
  });
});

describe("FilterChip count", () => {
  it("appends the count to the chip's name", () => {
    render(
      <FilterChip pressed={false} onPressedChange={jest.fn()} count={3}>
        Pending
      </FilterChip>,
    );
    expect(
      screen.getByRole("button", { name: "Pending 3" }),
    ).toBeInTheDocument();
  });
});
