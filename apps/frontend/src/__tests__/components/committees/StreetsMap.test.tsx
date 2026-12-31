/** How the street map starts: what it frames, and when it gives up. MapLibre is a stand-in, as jsdom has no WebGL. */
import React from "react";
import { act, render } from "@testing-library/react";

import type { EdShape } from "~/app/committees/workspace/map/mapModel";
import type * as LngLatFileModule from "~/app/committees/workspace/map/streets/lngLatFile";
import { StreetsMap } from "~/app/committees/workspace/map/streets/StreetsMap";

type MadeMap = {
  bounds: unknown;
  fitBounds: jest.Mock;
  fire: (event: string) => void;
};
const mockMade: MadeMap[] = [];

jest.mock("@protomaps/basemaps", () => ({ layers: () => [], namedFlavor: () => ({}) }));
jest.mock("pmtiles", () => ({
  Protocol: class {
    add = jest.fn();
  },
  PMTiles: class {
    source = { getKey: () => "streets" };
    getHeader = () => Promise.resolve({});
  },
}));
// Virtual, because the package has only an ES module build, which Jest can't resolve.
jest.mock("maplibre-gl", () => {
  class MockMap {
    fitBounds = jest.fn();
    remove = jest.fn();
    once = jest.fn();
    addControl = jest.fn();
    addImage = jest.fn();
    setFilter = jest.fn();
    setPaintProperty = jest.fn();
    setFeatureState = jest.fn();
    touchZoomRotate = { disableRotation: jest.fn() };
    keyboard = { disableRotation: jest.fn() };
    getSource = () => ({ setData: jest.fn() });
    getCanvas = () => document.createElement("canvas");
    private listeners = new Map<string, () => void>();
    on = (event: string, listener: () => void) => this.listeners.set(event, listener);
    fire = (event: string) => this.listeners.get(event)?.();
    bounds: unknown;
    constructor(options: { bounds: unknown }) {
      this.bounds = options.bounds;
      mockMade.push(this);
    }
  }
  class MockMarker {
    setLngLat = () => this;
    addTo = () => this;
    getElement = () => document.createElement("div");
  }
  return {
    Map: MockMap,
    Marker: MockMarker,
    AttributionControl: jest.fn(),
    NavigationControl: jest.fn(),
    LngLat: jest.fn(),
    addProtocol: jest.fn(),
    setWorkerUrl: jest.fn(),
  };
}, { virtual: true });
jest.mock("~/app/committees/workspace/map/streets/lngLatFile", () => {
  /** A one-degree step from (at, at). */
  const outline = (at: number) => ({
    p: [[[at * 1e6, at * 1e6, 1e6, 1e6]]],
    c: [at * 1e6, at * 1e6, 1],
  });
  return {
    ...jest.requireActual<typeof LngLatFileModule>(
      "~/app/committees/workspace/map/streets/lngLatFile",
    ),
    loadLngLatFile: () =>
      Promise.resolve({ eds: { 1001: outline(0), 1002: outline(5) }, towns: {}, areas: {} }),
  };
});

function shape(electionDistrict: number): EdShape {
  return {
    d: "",
    b: [0, 0, 1, 1],
    c: [0, 0, 1],
    rollup: {
      committeeListId: electionDistrict,
      cityTown: "ROCHESTER",
      legDistrict: 1,
      electionDistrict,
      filled: 1,
      totalSeats: 4,
      unassignedCount: 0,
      pendingCount: 0,
      designationWeight: null,
      missingWeightSeatNumbers: [],
    },
  };
}
const first = shape(1);
const second = shape(2);
const onProblem = jest.fn();

const map = (frame: EdShape[]) => (
  <StreetsMap
    boundaryFile="small.json"
    label="Map"
    rollups={[first.rollup, second.rollup]}
    shapes={[first, second]}
    frame={frame}
    matching={new Set()}
    coverage={{ status: "loading" }}
    selectedCommitteeId={null}
    markedAreas={new Set()}
    markDashed={false}
    onSelectCommittee={jest.fn()}
    onProblem={onProblem}
  />
);

function container(view: ReturnType<typeof render>) {
  const element = view.container.querySelector<HTMLElement>("[data-streets-map]");
  if (!element) throw new Error("no map container");
  return element;
}
function madeMap() {
  const made = mockMade.at(-1);
  if (!made) throw new Error("no map was made");
  return made;
}

beforeEach(() => {
  mockMade.length = 0;
  jest.clearAllMocks();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it("frames what was picked while it loaded, before and after the map was made", async () => {
  const view = render(map([first, second]));
  view.rerender(map([first]));
  await act(async () => undefined);
  expect(madeMap().bounds).toEqual([0, 0, 1, 1]);

  view.rerender(map([second]));
  container(view).style.position = "relative"; // as MapLibre's stylesheet does
  act(() => madeMap().fire("load"));
  expect(madeMap().fitBounds).toHaveBeenCalledTimes(1);
  expect(madeMap().fitBounds).toHaveBeenCalledWith([5, 5, 6, 6], expect.anything());

  view.rerender(map([{ ...second }]));
  expect(madeMap().fitBounds).toHaveBeenCalledTimes(1);
});

it("gives up after 20 seconds, not counting time in a hidden tab", () => {
  jest.useFakeTimers();
  const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  render(map([first]));
  act(() => jest.advanceTimersByTime(60_000));
  expect(onProblem).not.toHaveBeenCalled();

  visibility.mockReturnValue("visible");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    jest.advanceTimersByTime(19_000);
  });
  expect(onProblem).not.toHaveBeenCalled();
  act(() => jest.advanceTimersByTime(1_000));
  expect(onProblem).toHaveBeenCalledWith("streets");
});

it("asks again for a stylesheet that failed, so the next try can work", async () => {
  const dead = document.createElement("link");
  dead.rel = "stylesheet";
  document.head.append(dead);
  render(map([first]));
  await act(async () => undefined);
  act(() => madeMap().fire("load"));
  expect(onProblem).toHaveBeenCalledWith("library");
  expect(dead.isConnected).toBe(false);
  expect(document.head.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(1);
});
