/** How the street map starts: what it frames, and when it gives up. MapLibre is a stand-in, as jsdom has no WebGL. */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react";

import type { EdShape } from "~/app/committees/workspace/map/mapModel";
import type * as LngLatFileModule from "~/app/committees/workspace/map/streets/lngLatFile";
import { StreetsMap } from "~/app/committees/workspace/map/streets/StreetsMap";

type MadeMap = {
  bounds: unknown;
  fitBounds: jest.Mock;
  remove: jest.Mock;
  queryRenderedFeatures: jest.Mock;
  canvasContainer: HTMLElement;
  fire: (event: string, data?: unknown) => void;
};
const mockMade: MadeMap[] = [];
const mockGetHeader = jest.fn<Promise<unknown>, []>();
const mockLoadOutlines = jest.fn<Promise<unknown>, []>();

jest.mock("@protomaps/basemaps", () => ({ layers: () => [], namedFlavor: () => ({}) }));
jest.mock("pmtiles", () => ({
  Protocol: class {
    add = jest.fn();
  },
  PMTiles: class {
    source = { getKey: () => "streets" };
    getHeader = () => mockGetHeader();
  },
}));
// Virtual, because the package has only an ES module build, which Jest can't resolve.
jest.mock("maplibre-gl", () => {
  class MockMap {
    fitBounds = jest.fn();
    remove = jest.fn();
    addControl = jest.fn();
    addImage = jest.fn();
    setFilter = jest.fn();
    setPaintProperty = jest.fn();
    setFeatureState = jest.fn();
    touchZoomRotate = { disableRotation: jest.fn() };
    keyboard = { disableRotation: jest.fn() };
    getSource = () => ({ setData: jest.fn() });
    getCanvas = () => document.createElement("canvas");
    queryRenderedFeatures = jest.fn();
    canvasContainer = document.createElement("div");
    getCanvasContainer = () => this.canvasContainer;
    getContainer = () => this.container;
    private listeners: [string, (data?: unknown) => void][] = [];
    on = (event: string, listener: (data?: unknown) => void) => {
      this.listeners.push([event, listener]);
    };
    once = this.on;
    off = (event: string, listener: (data?: unknown) => void) => {
      this.listeners = this.listeners.filter(([e, l]) => e !== event || l !== listener);
    };
    fire = (event: string, data?: unknown) => {
      for (const [e, listener] of this.listeners) if (e === event) listener(data);
    };
    bounds: unknown;
    container: HTMLElement;
    constructor(options: { bounds: unknown; container: HTMLElement }) {
      this.bounds = options.bounds;
      this.container = options.container;
      this.container.append(this.canvasContainer);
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
  return {
    ...jest.requireActual<typeof LngLatFileModule>(
      "~/app/committees/workspace/map/streets/lngLatFile",
    ),
    loadLngLatFile: () => mockLoadOutlines(),
  };
});

/** A one-degree step from (at, at). */
const outline = (at: number) => ({
  p: [[[at * 1e6, at * 1e6, 1e6, 1e6]]],
  c: [at * 1e6, at * 1e6, 1],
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
const onSelectCommittee = jest.fn();
/** Of the map's pane, which jsdom doesn't lay out. */
let paneSize = 500;

const map = (frame: EdShape[]) => (
  <StreetsMap
    boundaryFile="small.json"
    label="Map"
    rollups={[first.rollup, second.rollup]}
    shapes={[first, second]}
    frame={frame}
    matching={new Set([1, 2])}
    coverage={{ status: "loading" }}
    selectedCommitteeId={null}
    markedAreas={new Set()}
    markDashed={false}
    onSelectCommittee={onSelectCommittee}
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

/** Renders the map and brings it to where its style has loaded. */
async function loadedMap(frame: EdShape[]) {
  const view = render(map(frame));
  await act(async () => undefined);
  container(view).style.position = "relative"; // as MapLibre's stylesheet does
  act(() => madeMap().fire("load"));
  return view;
}

beforeEach(() => {
  mockMade.length = 0;
  jest.clearAllMocks();
  paneSize = 500;
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => paneSize);
  jest.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => paneSize);
  mockGetHeader.mockResolvedValue({});
  mockLoadOutlines.mockResolvedValue({
    eds: { 1001: outline(0), 1002: outline(5) },
    towns: {},
    areas: {},
  });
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

it("gives up when MapLibre's stylesheet isn't there", async () => {
  render(map([first]));
  await act(async () => undefined);
  act(() => madeMap().fire("load"));
  expect(onProblem).toHaveBeenCalledWith("styles");
});

it("frames a pick made while its pane was hidden once the pane shows", async () => {
  const view = await loadedMap([first]);
  paneSize = 0;
  view.rerender(map([second]));
  act(() => madeMap().fire("resize"));
  expect(madeMap().fitBounds).not.toHaveBeenCalled();

  paneSize = 500;
  act(() => madeMap().fire("resize"));
  expect(madeMap().fitBounds).toHaveBeenCalledTimes(1);
  expect(madeMap().fitBounds).toHaveBeenCalledWith([5, 5, 6, 6], expect.anything());

  act(() => madeMap().fire("resize"));
  expect(madeMap().fitBounds).toHaveBeenCalledTimes(1);
});

it("frames again when it started in a hidden pane", async () => {
  paneSize = 0;
  await loadedMap([first]);
  expect(madeMap().fitBounds).not.toHaveBeenCalled();
  paneSize = 500;
  act(() => madeMap().fire("resize"));
  expect(madeMap().fitBounds).toHaveBeenCalledWith([0, 0, 1, 1], expect.anything());
});

it("gives up when the outline file fails to load", async () => {
  mockLoadOutlines.mockRejectedValue(new Error("404"));
  render(map([first]));
  await act(async () => undefined);
  expect(onProblem.mock.calls).toEqual([["outlines"]]);
  expect(mockMade).toHaveLength(0);
});

it("gives up when the street file's header can't be read", async () => {
  mockGetHeader.mockRejectedValue(new Error("404"));
  render(map([first]));
  await act(async () => undefined);
  expect(onProblem.mock.calls).toEqual([["streets"]]);
  expect(mockMade).toHaveLength(0);
});

it("gives up on an error before it has drawn", async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  await loadedMap([first]);
  act(() => madeMap().fire("error", { error: new Error("tile") }));
  expect(onProblem.mock.calls).toEqual([["streets"]]);
  expect(madeMap().remove).toHaveBeenCalled();
});

it("outlives an error once it has drawn, but not a lost WebGL context", async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  const view = await loadedMap([first]);
  act(() => madeMap().fire("idle"));
  expect(container(view).dataset.streetsMap).toBe("ready");
  act(() => madeMap().fire("error", { error: new Error("tile") }));
  expect(onProblem).not.toHaveBeenCalled();

  act(() => madeMap().fire("webglcontextlost"));
  expect(onProblem.mock.calls).toEqual([["webgl"]]);
});

it("opens the ED MapLibre finds under a click, and nothing where there is none", async () => {
  await loadedMap([first]);
  const { canvasContainer, queryRenderedFeatures } = madeMap();
  queryRenderedFeatures.mockReturnValue([]);
  fireEvent.click(canvasContainer, { clientX: 30, clientY: 40 });
  expect(onSelectCommittee).not.toHaveBeenCalled();

  queryRenderedFeatures.mockReturnValue([{ id: 1002 }]);
  fireEvent.click(canvasContainer, { clientX: 30, clientY: 40 });
  expect(queryRenderedFeatures).toHaveBeenLastCalledWith([30, 40], { layers: ["ed-fill"] });
  expect(onSelectCommittee.mock.calls).toEqual([[2]]);
});
