/** How the street map starts: what it frames and draws, and when it gives up. MapLibre is a stand-in, as jsdom has no WebGL. */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react";

import type { EdShape } from "~/app/committees/workspace/map/mapModel";
import { LEVEL_FILLS, NOT_MATCHING_FILL } from "~/app/committees/workspace/map/mapModel";
import type * as LngLatFileModule from "~/app/committees/workspace/map/streets/lngLatFile";
import { StreetsMap } from "~/app/committees/workspace/map/streets/StreetsMap";
import { MAX_ZOOM, STREETS_BOX } from "~/app/committees/workspace/map/streets/streetsModel";

type MapOptions = {
  bounds: unknown;
  container: HTMLElement;
  transformConstrain: (
    center: { lng: number; lat: number },
    zoom: number,
  ) => { center: { lng: number; lat: number }; zoom: number };
  style: { layers: { id: string }[] };
};
type MadeMap = {
  options: MapOptions;
  sources: Map<string, { setData: jest.Mock<void, [unknown]> }>;
  setFilter: jest.Mock<void, [string, unknown]>;
  setFeatureState: jest.Mock;
  fitBounds: jest.Mock;
  remove: jest.Mock;
  queryRenderedFeatures: jest.Mock;
  canvasContainer: HTMLElement;
  fire: (event: string, data?: unknown) => void;
};
const mockMade: MadeMap[] = [];
const mockGetHeader = jest.fn<Promise<unknown>, []>();
const mockLoadOutlines = jest.fn<Promise<unknown>, []>();
const mockLoadStyles = jest.fn<Promise<void>, [string, AbortSignal]>();
const mockAttribution = jest.fn<void, [unknown]>();
let mockCannotMake = false;

jest.mock("@protomaps/basemaps", () => ({
  layers: () =>
    ["earth", "roads_tunnels_minor", "roads_major", "boundaries", "pois"]
      .map((id) => ({ id, type: "line" }))
      .concat({ id: "places", type: "symbol" }),
  namedFlavor: () => ({}),
}));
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
    sources = new Map<string, { setData: jest.Mock }>();
    getSource = (id: string) => {
      const source = this.sources.get(id) ?? { setData: jest.fn() };
      this.sources.set(id, source);
      return source;
    };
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
    container: HTMLElement;
    constructor(readonly options: MapOptions) {
      if (mockCannotMake) throw new Error("no WebGL");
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
    AttributionControl: class {
      constructor(options: unknown) {
        mockAttribution(options);
      }
    },
    NavigationControl: jest.fn(),
    LngLat: class {
      constructor(
        readonly lng: number,
        readonly lat: number,
      ) {}
    },
    addProtocol: jest.fn(),
    setWorkerUrl: jest.fn(),
  };
}, { virtual: true });
jest.mock("~/app/committees/workspace/map/streets/mapStyles", () => ({
  loadMapStyles: (url: string, signal: AbortSignal) => mockLoadStyles(url, signal),
}));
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
const onDrawn = jest.fn();
const onSelectCommittee = jest.fn();
/** Of the map's pane, which jsdom doesn't lay out. */
let paneSize = 500;

const map = (
  frame: EdShape[],
  changes: Partial<React.ComponentProps<typeof StreetsMap>> = {},
) => (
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
    onDrawn={onDrawn}
    {...changes}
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
async function loadedMap(frame: EdShape[], changes?: Parameters<typeof map>[1]) {
  const view = render(map(frame, changes));
  await act(async () => undefined);
  act(() => madeMap().fire("load"));
  return view;
}

beforeEach(() => {
  mockMade.length = 0;
  mockCannotMake = false;
  jest.clearAllMocks();
  paneSize = 500;
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => paneSize);
  jest.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => paneSize);
  mockGetHeader.mockResolvedValue({});
  mockLoadStyles.mockResolvedValue();
  mockLoadOutlines.mockResolvedValue({
    eds: { 1001: outline(0), 1002: outline(5) },
    towns: {},
    areas: {},
  });
});
afterEach(() => {
  jest.restoreAllMocks();
});

it("frames what was picked while it loaded, before and after the map was made", async () => {
  const view = render(map([first, second]));
  view.rerender(map([first]));
  await act(async () => undefined);
  expect(madeMap().options.bounds).toEqual([0, 0, 1, 1]);

  view.rerender(map([second]));
  act(() => madeMap().fire("load"));
  expect(madeMap().fitBounds).toHaveBeenCalledTimes(1);
  expect(madeMap().fitBounds).toHaveBeenCalledWith([5, 5, 6, 6], expect.anything());

  view.rerender(map([{ ...second }]));
  expect(madeMap().fitBounds).toHaveBeenCalledTimes(1);
});

it("gives up when MapLibre's stylesheet fails to load", async () => {
  mockLoadStyles.mockRejectedValue(new Error("404"));
  render(map([first]));
  await act(async () => undefined);
  expect(onProblem.mock.calls).toEqual([["styles"]]);
  expect(mockMade).toHaveLength(0);
});

it("waits for MapLibre's stylesheet, and drops the download when it is unmounted", async () => {
  mockLoadStyles.mockReturnValue(new Promise(() => undefined));
  const view = render(map([first]));
  await act(async () => undefined);
  expect(mockMade).toHaveLength(0);
  const signal = mockLoadStyles.mock.lastCall?.[1];
  expect(signal?.aborted).toBe(false);
  view.unmount();
  expect(signal?.aborted).toBe(true);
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
  expect(onDrawn).toHaveBeenCalledTimes(1);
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

  // The end of a drag, and the zoom buttons, which are outside the canvas.
  fireEvent.click(canvasContainer, { buttons: 1 });
  fireEvent.click(madeMap().options.container);
  expect(onSelectCommittee).toHaveBeenCalledTimes(1);
});

it("gives up when MapLibre can't make a map", async () => {
  mockCannotMake = true;
  render(map([first]));
  await act(async () => undefined);
  expect(onProblem.mock.calls).toEqual([["webgl"]]);
});

it("hands MapLibre the outlines, fills and filters", async () => {
  mockLoadOutlines.mockResolvedValue({
    eds: { 1001: outline(0), 1002: outline(5) },
    towns: { ROCHESTER: outline(0) },
    areas: {},
  });
  const empty = { ...second, rollup: { ...second.rollup, filled: 0 } };
  const view = await loadedMap([first], { shapes: [first, empty] });
  const { sources, setFeatureState, setFilter } = madeMap();
  const features = (source: string) => sources.get(source)?.setData.mock.lastCall?.[0];
  expect(features("eds")).toMatchObject({
    features: [
      { id: 1001, geometry: { type: "MultiPolygon" } },
      { id: 1002, geometry: { type: "MultiPolygon" } },
    ],
  });
  expect(features("ed-numbers")).toMatchObject({
    features: [{ properties: { name: "1" } }, { properties: { name: "2" } }],
  });
  expect(features("towns")).toMatchObject({
    features: [{ properties: { name: "ROCHESTER" } }],
  });
  expect(features("areas")).toMatchObject({ features: [{}] });
  expect(setFeatureState.mock.calls).toEqual([
    [{ source: "eds", id: 1001 }, { fill: LEVEL_FILLS[1], faded: false }],
    [{ source: "eds", id: 1002 }, { fill: LEVEL_FILLS[0], faded: true }],
  ]);
  const filterOf = (layer: string): unknown =>
    setFilter.mock.calls.filter(([id]) => id === layer).at(-1)?.[1];
  expect(filterOf("ed-hatch")).toEqual(["in", ["id"], ["literal", [1002]]]);
  expect(filterOf("selected")).toEqual(["in", ["id"], ["literal", []]]);

  view.rerender(
    map([first], {
      shapes: [first, empty],
      matching: new Set([1]),
      selectedCommitteeId: 1,
      markedAreas: new Set(["marked"]),
    }),
  );
  expect(setFeatureState).toHaveBeenLastCalledWith(
    { source: "eds", id: 1002 },
    { fill: NOT_MATCHING_FILL, faded: true },
  );
  expect(filterOf("ed-hatch")).toEqual(["in", ["id"], ["literal", []]]);
  expect(filterOf("selected")).toEqual(["in", ["id"], ["literal", [1001]]]);
  expect(filterOf("selected-halo")).toEqual(["in", ["id"], ["literal", [1001]]]);
  expect(filterOf("area-border")).toEqual(["in", ["get", "name"], ["literal", ["marked"]]]);
});

it("limits the view, credits OpenStreetMap and puts the fills under the roads", async () => {
  await loadedMap([first]);
  const { transformConstrain, style } = madeMap().options;
  expect(transformConstrain({ lng: -77.6, lat: 43.2 }, 25).zoom).toBe(MAX_ZOOM);
  const { center } = transformConstrain({ lng: -70, lat: 50 }, 13);
  expect(center.lng).toBeLessThan(STREETS_BOX[2]);
  expect(center.lat).toBeLessThan(STREETS_BOX[3]);
  expect(mockAttribution).toHaveBeenCalledWith({
    compact: false,
    customAttribution: expect.stringMatching(
      /openstreetmap\.org\/copyright.*© OpenStreetMap/,
    ) as string,
  });
  expect(style.layers.map((layer) => layer.id)).toEqual([
    "earth",
    "ed-fill",
    "ed-hatch",
    "roads_tunnels_minor",
    "roads_major",
    "ed-border",
    "town-border",
    "area-border",
    "selected-halo",
    "selected",
    "places",
    "ed-number",
  ]);
});
