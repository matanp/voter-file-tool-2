import React from "react";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import ReportsLoading from "~/app/reports/loading";

describe("ReportsLoading", () => {
  it("tells screen readers it's loading once, and hides the drawing", () => {
    render(<ReportsLoading />);

    expect(screen.getAllByText("Loading reports")).toHaveLength(1);
    expect(screen.getByRole("status")).toContainElement(
      screen.getByText("Loading reports"),
    );
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("draws one list at the page's default width", () => {
    const { container } = render(<ReportsLoading />);

    expect(screen.getAllByRole("list", { hidden: true })).toHaveLength(1);
    expect(container.querySelector(".max-w-6xl")).toBeInTheDocument();
  });
});
