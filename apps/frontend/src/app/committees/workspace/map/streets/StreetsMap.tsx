"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import { layers as streetLayers, namedFlavor, type Flavor } from "@protomaps/basemaps";
import {
  addProtocol,
  AttributionControl,
  LngLat,
  Map as MapLibre,
  Marker,
  NavigationControl,
  setWorkerUrl,
  type AddLayerObject,
  type GeoJSONSource,
  type FilterSpecification,
} from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import { PMTiles, Protocol } from "pmtiles";

import { cn } from "~/lib/utils";
import {
  EMPTY_STRIPE,
  ltedCode,
  NOT_MATCHING_FILL,
  type EdShape,
} from "../mapModel";
import { MapPointer, type MapPointerProps } from "../MapPointer";
import { loadLngLatFile, type LngLatFile } from "./lngLatFile";
import type { StreetsProblem } from "./StreetsOrSvg";
import {
  areaFeatures,
  boxAround,
  edFeatures,
  edLooks,
  keepOnBox,
  MAX_ZOOM,
  STREETS_BOX,
  streetsFolder,
  townFeatures,
} from "./streetsModel";

// Webpack hides the library's own address from it, so it can't find its worker by itself.
setWorkerUrl(
  new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href,
);
const protocol = new Protocol();
addProtocol("pmtiles", protocol.tile);

/** After this a stalled start counts as failed, and the SVG map is drawn. */
const START_TIMEOUT_MS = 20_000;

/** The county office building, 39 West Main Street, from the state's address points. */
const SAMPLE_PIN: [number, number] = [-77.613579, 43.155146];

const CREDIT =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>';

export type StreetsMapProps = Omit<
  MapPointerProps,
  "committeeAt" | "children" | "className"
> & {
  /** `CommitteeTerm.boundaryFile`. The outlines come from the file built beside it. */
  boundaryFile: string;
  /** Accessible name. The EDs inside aren't exposed one by one. */
  label: string;
  shapes: EdShape[];
  /** What to fit; the other shapes are drawn faded. */
  frame: EdShape[];
  selectedCommitteeId: number | null;
  /** `areaKey`s of the areas to outline. */
  markedAreas: ReadonlySet<string>;
  markDashed: boolean;
  onProblem: (problem: StreetsProblem) => void;
};

/** Diagonal stripes on a clear ground, drawn over the fill. Tiles with itself. */
function hatching() {
  const size = 16;
  const data = new Uint8ClampedArray(size * size * 4);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(EMPTY_STRIPE.slice(i, i + 2), 16));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if ((x + y) % size < 5) data.set([r ?? 0, g ?? 0, b ?? 0, 255], (y * size + x) * 4);
    }
  }
  return { width: size, height: size, data };
}

const withId = (ids: number[]): FilterSpecification => ["in", ["id"], ["literal", ids]];
const withName = (names: string[]): FilterSpecification => [
  "in",
  ["get", "name"],
  ["literal", names],
];

/** Under the streets, so they stay visible. */
const FILLS: AddLayerObject[] = [
  {
    id: "ed-fill",
    type: "fill",
    source: "eds",
    paint: {
      "fill-color": ["to-color", ["feature-state", "fill"], NOT_MATCHING_FILL],
      "fill-opacity": ["case", ["to-boolean", ["feature-state", "faded"]], 0.3, 0.9],
      "fill-antialias": false,
    },
  },
  {
    id: "ed-hatch",
    type: "fill",
    source: "eds",
    filter: withId([]),
    paint: {
      "fill-pattern": "hatching",
      "fill-opacity": ["case", ["to-boolean", ["feature-state", "faded"]], 0.3, 0.9],
    },
  },
];

/** Over the streets, under their names. */
const BORDERS: AddLayerObject[] = [
  {
    id: "ed-border",
    type: "line",
    source: "eds",
    paint: {
      "line-color": "#334155",
      "line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.4, 12, 1, 15, 2],
    },
  },
  {
    id: "town-border",
    type: "line",
    source: "towns",
    paint: { "line-color": "#0f172a", "line-width": 2 },
  },
  {
    id: "area-border",
    type: "line",
    source: "areas",
    filter: withName([]),
    paint: { "line-color": "#a21caf", "line-width": 4 },
  },
  ...(
    [
      ["selected-halo", "#fff", 7],
      ["selected", "#000", 3.5],
    ] as const
  ).map(
    ([id, color, width]): AddLayerObject => ({
      id,
      type: "line",
      source: "eds",
      filter: withId([]),
      paint: { "line-color": color, "line-width": width },
    }),
  ),
];

/** On top, so a street name gives way to an ED number and not the reverse. */
const NUMBERS: AddLayerObject = {
  id: "ed-number",
  type: "symbol",
  source: "ed-numbers",
  minzoom: 11,
  layout: {
    "text-field": ["get", "name"],
    "text-font": ["Noto Sans Medium"],
    "text-size": ["interpolate", ["linear"], ["zoom"], 11, 11, 15, 18],
    // The roomiest districts get their number first.
    "symbol-sort-key": ["-", 0, ["get", "room"]],
  },
  paint: {
    "text-color": "#0f172a",
    "text-halo-color": "#fff",
    "text-halo-width": 2,
  },
};

/** False while the map's pane is hidden, when MapLibre assumes 400 by 300 pixels. */
const hasSize = (element: HTMLElement) =>
  element.clientWidth > 0 && element.clientHeight > 0;

const codesIn = (framed: string) => framed.split(",").map(Number);

const emptySource = {
  type: "geojson" as const,
  data: { type: "FeatureCollection" as const, features: [] },
};

const INK = "#0f172a";
/** Names dark enough to read over every shade, each with its white edge. */
const FLAVOR: Flavor = {
  ...namedFlavor("light"),
  background: "#f1f5f9",
  city_label: INK,
  city_label_halo: "#fff",
  subplace_label: INK,
  subplace_label_halo: "#fff",
  roads_label_minor: INK,
  roads_label_minor_halo: "#fff",
  roads_label_major: INK,
  roads_label_major_halo: "#fff",
};

function createMap(
  container: HTMLElement,
  streetsUrl: string,
  archive: PMTiles,
  bounds: [number, number, number, number],
): MapLibre {
  protocol.add(archive);
  // The county's own borders replace OpenStreetMap's, and its places of interest would crowd the numbers.
  const streets = streetLayers("streets", FLAVOR, { lang: "en" }).filter(
    (layer) => !/^(boundaries|boundaries_country|pois)$/.test(layer.id),
  );
  const firstRoad = streets.findIndex((layer) => layer.id.startsWith("roads_tunnels"));
  const firstName = streets.findIndex((layer) => layer.type === "symbol");
  return new MapLibre({
    container,
    bounds,
    fitBoundsOptions: { padding: 12 },
    // Only turns the + button off there. `keepOnBox` is what stops the zoom.
    maxZoom: MAX_ZOOM,
    dragRotate: false,
    touchPitch: false,
    renderWorldCopies: false,
    attributionControl: false,
    transformConstrain: (center, zoom) => {
      const kept = keepOnBox(
        STREETS_BOX,
        { width: container.clientWidth, height: container.clientHeight },
        center,
        zoom,
      );
      return { center: new LngLat(kept.lng, kept.lat), zoom: kept.zoom };
    },
    style: {
      version: 8,
      glyphs: `${streetsUrl}/fonts/{fontstack}/{range}.pbf`,
      sprite: `${streetsUrl}/sprites/light`,
      sources: {
        streets: { type: "vector", url: `pmtiles://${archive.source.getKey()}` },
        eds: emptySource,
        "ed-numbers": emptySource,
        towns: emptySource,
        areas: emptySource,
      },
      layers: [
        ...streets.slice(0, firstRoad),
        ...FILLS,
        ...streets.slice(firstRoad, firstName),
        ...BORDERS,
        ...streets.slice(firstName),
        NUMBERS,
      ] as never,
    },
  });
}

/** The committee map over OpenStreetMap streets. Calls `onProblem` when it can't be drawn. */
export function StreetsMap({
  boundaryFile,
  label,
  shapes,
  frame,
  selectedCommitteeId,
  markedAreas,
  markDashed,
  onProblem,
  ...pointer
}: StreetsMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<{
    map: MapLibre;
    file: LngLatFile;
    onDrawn: () => void;
  } | null>(null);
  /** Hidden until the districts are over the streets, so it never shows one without the other. */
  const [drawn, setDrawn] = useState(false);
  // By value: `frame` is a new array whenever the committees reload, which mustn't move the map.
  const framed = frame.map((s) => ltedCode(s.rollup)).join();
  const latestFramed = useRef(framed);
  latestFramed.current = framed;
  /** The EDs the map was last fitted to. */
  const fitted = useRef("");

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let map: MapLibre | null = null;
    let over = false;
    let isDrawn = false;
    const controller = new AbortController();
    const stop = () => {
      over = true;
      window.clearTimeout(timer);
      controller.abort();
      // Removing the map loses its WebGL context on purpose, which `over` keeps from counting as a problem.
      map?.remove();
      map = null;
    };
    const fail = (problem: StreetsProblem) => {
      if (over) return;
      stop();
      onProblem(problem);
    };
    // A hidden tab draws nothing, so its time doesn't count.
    let timer = 0;
    const startTimer = () => {
      window.clearTimeout(timer);
      if (isDrawn || document.visibilityState === "hidden") return;
      timer = window.setTimeout(() => fail("streets"), START_TIMEOUT_MS);
    };
    document.addEventListener("visibilitychange", startTimer, {
      signal: controller.signal,
    });
    startTimer();

    const start = async () => {
      const streetsUrl = streetsFolder(
        process.env.NEXT_PUBLIC_STREETS_URL ?? "",
        window.location.origin,
      );
      const archive = new PMTiles(`${streetsUrl}/monroe.pmtiles`);
      const [file] = await Promise.all([
        loadLngLatFile(boundaryFile, controller.signal).catch((error: unknown) => {
          fail("outlines");
          throw error;
        }),
        archive.getHeader().catch((error: unknown) => {
          fail("streets");
          throw error;
        }),
      ]);
      if (over) return;
      const toFrame = latestFramed.current;
      fitted.current = hasSize(element) ? toFrame : "";
      const box = boxAround(codesIn(toFrame), file) ?? STREETS_BOX;
      try {
        map = createMap(element, streetsUrl, archive, box);
      } catch {
        fail("webgl");
        return;
      }
      const created = map;
      created.touchZoomRotate.disableRotation();
      created.keyboard.disableRotation();
      created.addControl(new NavigationControl({ showCompass: false }), "top-right");
      created.addControl(
        new AttributionControl({ compact: false, customAttribution: CREDIT }),
        "bottom-right",
      );
      const pin = new Marker({ color: "#be123c" }).setLngLat(SAMPLE_PIN).addTo(created);
      const pinName = "Sample pin: County Office Building, 39 West Main Street";
      pin.getElement().title = pinName;
      pin.getElement().setAttribute("aria-label", pinName);
      created.on("webglcontextlost", () => fail("webgl"));
      // Once the map is up, a tile that fails leaves a gap in the streets, not in the districts.
      created.on("error", ({ error }) => {
        console.error("Street map:", error);
        if (!isDrawn) fail("streets");
      });
      created.on("load", () => {
        // The stylesheet can fail on its own, which leaves the credit and buttons out of place.
        if (getComputedStyle(element).position !== "relative") {
          fail("styles");
          return;
        }
        created.addImage("hatching", hatching(), { pixelRatio: 2 });
        const onDrawn = () => {
          isDrawn = true;
          window.clearTimeout(timer);
          setDrawn(true);
        };
        setReady({ map: created, file, onDrawn });
      });
    };
    // Each failure has already been reported by `fail`.
    start().catch(() => fail("streets"));
    return () => {
      stop();
      setReady(null);
      setDrawn(false);
    };
  }, [boundaryFile, onProblem]);

  useEffect(() => {
    ready?.map.getCanvas().setAttribute("aria-label", label);
  }, [ready, label]);

  useEffect(() => {
    if (!ready) return;
    const { map, file } = ready;
    const setData = (source: string, data: FeatureCollection) =>
      void map.getSource<GeoJSONSource>(source)?.setData(data);
    const eds = edFeatures(shapes, file);
    setData("eds", eds.outlines);
    setData("ed-numbers", eds.numbers);
    setData("towns", townFeatures(shapes, file));
    setData("areas", areaFeatures(shapes, file));
    void map.once("idle", ready.onDrawn);
  }, [ready, shapes]);

  const { matching } = pointer;
  useEffect(() => {
    if (!ready) return;
    const looks = edLooks(shapes, matching, frame);
    for (const [id, { fill, faded }] of looks) {
      ready.map.setFeatureState({ source: "eds", id }, { fill, faded });
    }
    const hatched = [...looks].flatMap(([id, look]) => (look.hatched ? [id] : []));
    ready.map.setFilter("ed-hatch", withId(hatched));
  }, [ready, shapes, matching, frame]);

  useEffect(() => {
    if (!ready) return;
    const selected = shapes.find((s) => s.rollup.committeeListId === selectedCommitteeId);
    const ids = selected ? [ltedCode(selected.rollup)] : [];
    for (const layer of ["selected-halo", "selected"]) {
      ready.map.setFilter(layer, withId(ids));
    }
  }, [ready, shapes, selectedCommitteeId]);

  useEffect(() => {
    if (!ready) return;
    ready.map.setFilter("area-border", withName([...markedAreas]));
    ready.map.setPaintProperty("area-border", "line-dasharray", markDashed ? [2, 1] : undefined);
  }, [ready, markedAreas, markDashed]);

  useEffect(() => {
    if (!ready) return;
    const { map, file } = ready;
    const fit = (duration: number) => {
      if (fitted.current === framed || !hasSize(map.getContainer())) return;
      fitted.current = framed;
      const box = boxAround(codesIn(framed), file);
      if (box) map.fitBounds(box, { padding: 24, duration });
    };
    fit(600);
    // For a pick made while the pane was hidden.
    const onResize = () => fit(0);
    map.on("resize", onResize);
    return () => void map.off("resize", onResize);
  }, [ready, framed]);

  const committeeAt = useCallback(
    (event: React.MouseEvent) => {
      if (!ready || event.buttons !== 0) return null;
      const { map } = ready;
      const canvas = map.getCanvasContainer();
      // Not the zoom buttons or the credit.
      if (!(event.target instanceof Node) || !canvas.contains(event.target)) return null;
      const { left, top } = canvas.getBoundingClientRect();
      const [ed] = map.queryRenderedFeatures(
        [event.clientX - left, event.clientY - top],
        { layers: ["ed-fill"] },
      );
      return (
        shapes.find((s) => ltedCode(s.rollup) === ed?.id)?.rollup.committeeListId ?? null
      );
    },
    [ready, shapes],
  );

  return (
    <MapPointer
      {...pointer}
      committeeAt={committeeAt}
      className="relative flex min-h-[380px] flex-1 flex-col"
    >
      {/* Two elements, because MapLibre's own styles would undo `absolute` on its container. */}
      <div className={cn("absolute inset-0 text-xs", !drawn && "invisible")}>
        <div
          ref={container}
          data-streets-map={drawn ? "ready" : "loading"}
          className="h-full w-full"
        />
      </div>
      {!drawn && (
        <p role="status" className="p-4 text-sm text-slate-600">
          Loading street map…
        </p>
      )}
    </MapPointer>
  );
}
