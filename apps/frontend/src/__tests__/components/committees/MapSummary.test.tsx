import React from "react";
import { render, screen } from "@testing-library/react";

import {
  MapSummary,
  type MapSummaryProps,
} from "~/app/committees/workspace/map/MapSummary";

function renderSummary(committees: MapSummaryProps["committees"]) {
  render(
    <MapSummary
      committees={committees}
      rollups={[]}
      coverage={{ status: "loading" }}
      onRetryCoverage={() => undefined}
      zoom={{ town: null, ld: null }}
      view={{
        sort: { key: "empty", direction: "descending" },
        setSort: () => undefined,
        toggled: new Map(),
        setExpanded: () => undefined,
      }}
      onPick={() => undefined}
      pickOpens="zoom"
      emptyAreas={{
        areas: { status: "loading" },
        onRetry: () => undefined,
        chosen: null,
        expanded: { isExpanded: () => false, setExpanded: () => undefined },
        onSelectCommittee: () => undefined,
      }}
    />,
  );
}

describe("MapSummary", () => {
  it.each([
    ["partial", "Loading counts by town…"],
    ["failed", /some didn't load/],
  ] as const)("shows no totals when the committees are %s", (committees, text) => {
    renderSummary(committees);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Connected empty areas" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("shows the table once they are complete", () => {
    renderSummary("complete");
    expect(screen.getByRole("table", { name: "By town" })).toBeInTheDocument();
  });
});
