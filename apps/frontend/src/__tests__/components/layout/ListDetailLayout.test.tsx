import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";

import {
  ListCollapseButton,
  ListDetailBackButton,
  ListDetailLayout,
} from "~/components/layout/ListDetailLayout";

function Layout({ showDetail = false }: { showDetail?: boolean }) {
  return (
    <ListDetailLayout
      idPrefix="things"
      listLabel="Thing list"
      detailLabel="Thing detail"
      detailId="thing-detail"
      collapseLabel="Hide thing list"
      expandLabel="Show thing list"
      showDetail={showDetail}
      list={({ collapseButtonProps }) => (
        <>
          <ListCollapseButton {...collapseButtonProps} />
          <p>rows</p>
        </>
      )}
      detail={<p>detail body</p>}
    />
  );
}

describe("ListDetailLayout", () => {
  it("can split at lg instead of md", () => {
    render(
      <ListDetailLayout
        idPrefix="things"
        listLabel="Thing list"
        detailLabel="Thing detail"
        showDetail={false}
        splitAt="lg"
        list={<p>rows</p>}
        detail={<p>detail body</p>}
      />,
    );
    const detail = screen.getByRole("region", { name: "Thing detail" });
    expect(detail).toHaveClass("hidden", "lg:flex");
    expect(detail).not.toHaveClass("md:flex");
  });

  it("labels both panes and wires the collapse toggle to the list", () => {
    render(<Layout />);
    const list = screen.getByRole("complementary", { name: "Thing list" });
    expect(list).toHaveAttribute("id", "things-pane");
    expect(
      screen.getByRole("region", { name: "Thing detail" }),
    ).toHaveAttribute("id", "thing-detail");
    const hide = screen.getByRole("button", { name: "Hide thing list" });
    expect(hide).toHaveAttribute("aria-controls", "things-pane");
    expect(hide).toHaveAttribute("aria-expanded", "true");
  });

  it("collapses the list to a show strip and back, moving focus with the toggle", async () => {
    const user = userEvent.setup();
    render(<Layout />);
    await user.click(screen.getByRole("button", { name: "Hide thing list" }));

    const show = screen.getByRole("button", { name: "Show thing list" });
    expect(show).toHaveFocus();
    expect(show).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("complementary", { hidden: true })).toHaveClass(
      "md:hidden",
    );

    await user.click(show);
    expect(
      screen.queryByRole("button", { name: "Show thing list" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Hide thing list" }),
    ).toHaveFocus();
    expect(screen.getByRole("complementary")).toHaveClass("md:flex");
  });

  it("shows one pane below md, chosen by showDetail", () => {
    const { rerender } = render(<Layout />);
    expect(screen.getByRole("complementary")).toHaveClass("flex");
    expect(screen.getByRole("region")).toHaveClass("hidden", "md:flex");

    rerender(<Layout showDetail />);
    expect(screen.getByRole("complementary", { hidden: true })).toHaveClass(
      "hidden",
      "md:flex",
    );
    expect(screen.getByRole("region")).toHaveClass("flex");
    expect(screen.getByRole("region")).not.toHaveClass("hidden");
  });

  it("switches the hide-list and Back buttons at lg too", () => {
    render(
      <ListDetailLayout
        idPrefix="things"
        listLabel="Thing list"
        detailLabel="Thing detail"
        showDetail={false}
        splitAt="lg"
        list={({ collapseButtonProps }) => (
          <ListCollapseButton splitAt="lg" {...collapseButtonProps} />
        )}
        detail={
          <ListDetailBackButton splitAt="lg" onClick={() => undefined}>
            Back to things
          </ListDetailBackButton>
        }
      />,
    );
    const hide = screen.getByRole("button", { name: "Hide list" });
    expect(hide).toHaveClass("hidden", "lg:block");
    expect(hide).not.toHaveClass("md:block");
    const back = screen.getByRole("button", { name: "Back to things" });
    expect(back).toHaveClass("lg:hidden");
    expect(back).not.toHaveClass("md:hidden");
  });
});
