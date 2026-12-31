/**
 * Which map is drawn: the street map, or the SVG map with the reason. jsdom has no WebGL, so the
 * street map itself is a stand-in here; its drawing is checked in a browser.
 */
import React from "react";
import { act, render, screen } from "@testing-library/react";

import { StreetsOrSvg } from "~/app/committees/workspace/map/streets/StreetsOrSvg";
import type { StreetsMapProps } from "~/app/committees/workspace/map/streets/StreetsMap";

let mockLoads = 0;
let reportProblem: StreetsMapProps["onProblem"] = () => undefined;
jest.mock("~/app/committees/workspace/map/streets/StreetsMap", () => {
  mockLoads += 1;
  return {
    StreetsMap: ({ onProblem }: StreetsMapProps) => {
      reportProblem = onProblem;
      return <p>Street map</p>;
    },
  };
});

const getContext = jest.spyOn(HTMLCanvasElement.prototype, "getContext");

function renderMap() {
  render(
    <StreetsOrSvg
      svg={<p>SVG map</p>}
      boundaryFile="small.json"
      label="Map"
      rollups={[]}
      shapes={[]}
      frame={[]}
      matching={new Set()}
      coverage={{ status: "loading" }}
      selectedCommitteeId={null}
      markedAreas={new Set()}
      markDashed={false}
      onSelectCommittee={jest.fn()}
    />,
  );
}

// First: the stand-in stays loaded once a test has asked for it.
it("draws the SVG map and says why without WebGL, and doesn't load the street map", async () => {
  getContext.mockReturnValue(null);
  renderMap();
  expect(screen.getByText("SVG map")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(/simple map.*can't draw it/);
  await act(async () => undefined);
  expect(mockLoads).toBe(0);
});

it.each([
  ["webgl", /stopped drawing it/],
  ["outlines", /district outlines didn't load/],
  ["streets", /street files didn't load/],
] as const)("goes back to the SVG map on a %s problem", async (problem, reason) => {
  getContext.mockReturnValue({ getExtension: () => null } as unknown as RenderingContext); // only checked for null
  renderMap();
  expect(await screen.findByText("Street map")).toBeInTheDocument();
  expect(screen.queryByText("SVG map")).not.toBeInTheDocument();
  act(() => reportProblem(problem));
  expect(screen.getByText("SVG map")).toBeInTheDocument();
  expect(screen.queryByText("Street map")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(reason);
});
