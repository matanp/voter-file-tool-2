/** The map drawing on its own: what it draws, says, counts and passes back. */
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  CommitteeMap,
  type CommitteeMapProps,
} from "~/app/committees/workspace/map/CommitteeMap";
import {
  BOUNDARY_FILE_TIMEOUT_MS,
  useBoundaryFile,
} from "~/app/committees/workspace/map/useBoundaryFile";
import type { LeaderCoverage } from "~/app/committees/workspace/map/useLeaderCoverage";
import type { AreaCoverage } from "~/lib/committees/leaderCoverage";
import { summarizeEdRollups } from "~/lib/summarizeEdRollups";
import type { EdRollup } from "~/lib/validations/committee";
import small from "~/__tests__/fixtures/boundaries/small.json";
import { fetchJsonResponse, installFetchMock } from "../../utils/mocks";

/** Ids are the LTED codes in `small.json`. */
function rollup(cityTown: string, id: number, filled: number): EdRollup {
  return {
    committeeListId: id,
    cityTown,
    legDistrict: Math.floor(id / 1000),
    electionDistrict: id % 1000,
    filled,
    totalSeats: 4,
    unassignedCount: 0,
    pendingCount: 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
  };
}
const ALL = [
  rollup("GREECE", 50001, 0),
  rollup("GREECE", 50002, 1),
  rollup("GREECE", 50003, 4),
  rollup("ROCHESTER", 1001, 0),
  rollup("ROCHESTER", 1002, 3),
  rollup("ROCHESTER", 2001, 2),
];
const UNDRAWN = rollup("GREECE", 50099, 0);

function covered(...areas: Omit<AreaCoverage, "hasOpenInvite">[]): LeaderCoverage {
  return {
    status: "ready",
    areas: new Map(
      areas.map((a) => [`${a.cityTown}|${a.legDistrict}`, { ...a, hasOpenInvite: false }]),
    ),
  };
}
const COVERAGE = covered(
  { cityTown: "GREECE", legDistrict: 50, state: "hasLeader", leaders: ["Pat Doe"] },
  { cityTown: "ROCHESTER", legDistrict: 1, state: "noLeader", leaders: [] },
  { cityTown: "ROCHESTER", legDistrict: 2, state: "noLeader", leaders: [] },
);

const user = userEvent.setup();
const onSelectCommittee = jest.fn();
const onZoom = jest.fn();
let fetchMock: ReturnType<typeof installFetchMock>;
let fileNumber = 0;
let boundaryFile = "";

beforeEach(() => {
  jest.clearAllMocks();
  // Loaded files are kept by name, so each test needs its own.
  boundaryFile = `map-${++fileNumber}.json`;
  fetchMock = installFetchMock(async () => fetchJsonResponse(small));
});

const ids = (rollups: EdRollup[]) => new Set(rollups.map((r) => r.committeeListId));

function TestMap(props: Partial<CommitteeMapProps>) {
  const [markCoverage, setMarkCoverage] = React.useState(false);
  const { boundaries, retry } = useBoundaryFile(boundaryFile);
  return (
    <CommitteeMap
      boundaries={boundaries}
      onRetryBoundaries={retry}
      rollups={ALL}
      matching={ids(props.rollups ?? ALL)}
      coverage={COVERAGE}
      zoom={{ town: null, ld: null }}
      selectedCommitteeId={null}
      onSelectCommittee={onSelectCommittee}
      onZoom={onZoom}
      markCoverage={markCoverage}
      onMarkCoverageChange={setMarkCoverage}
      {...props}
    />
  );
}
async function renderMap(props: Partial<CommitteeMapProps> = {}) {
  const view = render(<TestMap {...props} />);
  await screen.findByRole("img", { name: /^Map of seats filled/ });
  return view;
}

const mainMap = () => screen.getByRole("img", { name: /^Map of seats filled/ });
const ed = (id: number, svg: HTMLElement = mainMap()) => {
  const path = svg.querySelector(`[data-map-committee="${id}"]`);
  if (!path) throw new Error(`ED ${id} isn't drawn`);
  return path;
};
const details = () => document.querySelector("[data-map-details]");
const openLine = () => document.querySelector("[data-open-committee]");
const legend = () =>
  within(screen.getByRole("list", { name: "Seats filled" }))
    .getAllByRole("listitem")
    .map((li) => li.textContent);
const map = () => screen.getByRole("group", { name: "Election district map" });

describe("legend", () => {
  it("adds up to the header's totals, counting committees with no shape", async () => {
    const rollups = [...ALL, UNDRAWN];
    await renderMap({ rollups });
    expect(legend()).toEqual([
      "Empty (3)", "1 filled (1)", "2 filled (1)", "3 filled (1)", "Full (1)",
    ]);
    const header = summarizeEdRollups(rollups);
    expect(header.edCount).toBe(3 + 1 + 1 + 1 + 1);
    expect(header.vacant).toBe(3 * 4 + 3 + 2 + 1);
  });

  it("counts only committees that match every filter, town and LD included", async () => {
    await renderMap({
      matching: ids(ALL.filter((r) => r.filled < 4)),
      zoom: { town: "GREECE", ld: null },
    });
    expect(legend()).toEqual([
      "Empty (1)", "1 filled (1)", "2 filled (0)", "3 filled (0)", "Full (0)", "Doesn't match (1)",
    ]);
  });
});

describe("drawing", () => {
  it("hatches empty committees and grays those that don't match", async () => {
    await renderMap({ matching: new Set([50001, 50002]) });
    expect(ed(50001).getAttribute("fill")).toMatch(/^url\(#hatch-[\w-]+\)$/);
    const hatch = ed(50001).getAttribute("fill")?.slice(5, -1);
    expect(mainMap().querySelector("pattern")).toHaveAttribute("id", hatch);
    expect(ed(1001).getAttribute("fill")).toBe(ed(50003).getAttribute("fill"));
    expect(ed(1001).getAttribute("fill")).not.toBe(ed(50002).getAttribute("fill"));
  });

  it("draws town borders over the EDs", async () => {
    await renderMap();
    const borders = [...mainMap().querySelectorAll("[data-town-border]")];
    expect(borders.map((b) => b.getAttribute("data-town-border"))).toEqual(["GREECE", "ROCHESTER"]);
    expect(Number(borders[0]?.getAttribute("stroke-width"))).toBeGreaterThan(
      Number(ed(50001).getAttribute("stroke-width")),
    );
  });

  it("frames the zoom, with its neighbors faded and its EDs numbered", async () => {
    const { rerender } = await renderMap();
    const county = mainMap().getAttribute("viewBox");
    expect(mainMap()).toHaveTextContent("GreeceRochester");
    rerender(<TestMap zoom={{ town: "ROCHESTER", ld: 1 }} />);
    expect(mainMap().getAttribute("viewBox")).not.toBe(county);
    expect(ed(1001)).toHaveAttribute("opacity", "1");
    expect(ed(2001)).toHaveAttribute("opacity", "0.3");
    expect(mainMap().querySelector("[data-map-names]")?.textContent).toBe("12");
    rerender(<TestMap zoom={{ town: "ROCHESTER", ld: null }} />);
    expect(mainMap().querySelector("[data-map-names]")?.textContent).toBe("1-11-22-1");
  });

  it("enlarges Rochester at county zoom only", async () => {
    const { rerender } = await renderMap();
    const city = screen.getByRole("img", { name: "Rochester, enlarged" });
    expect(city.querySelectorAll("[data-map-committee]")).toHaveLength(3);
    await user.click(ed(2001, city));
    expect(onSelectCommittee).toHaveBeenCalledWith(2001);
    await user.click(screen.getByRole("button", { name: "Rochester, enlarged" }));
    expect(onZoom).toHaveBeenCalledWith({ town: "ROCHESTER", ld: null });
    rerender(<TestMap zoom={{ town: "ROCHESTER", ld: null }} />);
    expect(screen.queryByRole("img", { name: "Rochester, enlarged" })).not.toBeInTheDocument();
  });

  it("frames and outlines the EDs it is given, instead of the zoom", async () => {
    await renderMap({
      outlinedEds: new Set([1002, 50001]),
      zoom: { town: "GREECE", ld: null },
    });
    const outlined = [...mainMap().querySelectorAll("[data-outlined-ed]")];
    expect(outlined.map((p) => p.getAttribute("data-outlined-ed"))).toEqual(["50001", "1002"]);
    expect(ed(1002)).toHaveAttribute("opacity", "1");
    expect(ed(50002)).toHaveAttribute("opacity", "0.3");
    expect(legend()[0]).toBe("Empty (1)");
    await user.click(screen.getByRole("button", { name: "Zoom out to the county" }));
    expect(onZoom).toHaveBeenCalledWith({ town: null, ld: null });
  });
});

it("outlines the open committee, enlarged too, outside the zoom and the filters", async () => {
  const outlines = (svg: HTMLElement) =>
    [...svg.querySelectorAll("[data-selected-ed]")].map((p) => p.getAttribute("d"));
  const { rerender } = await renderMap();
  expect(outlines(mainMap())).toEqual([]);

  rerender(<TestMap selectedCommitteeId={2001} matching={new Set([50001])} />);
  const shape = small.eds["2001"].d;
  expect(outlines(mainMap())).toEqual([shape, shape]);
  expect(outlines(screen.getByRole("img", { name: "Rochester, enlarged" }))).toEqual([shape, shape]);

  rerender(<TestMap selectedCommitteeId={2001} zoom={{ town: "GREECE", ld: null }} />);
  expect(outlines(mainMap())).toEqual([shape, shape]);
  expect(openLine()).toHaveTextContent("Open: Rochester LD 2 ED 1");
});

describe("clicks and pointing", () => {
  it("opens the ED clicked, and never lets a name or border take the click", async () => {
    await renderMap();
    await user.click(ed(50001));
    expect(onSelectCommittee).toHaveBeenCalledWith(50001);
    for (const el of mainMap().querySelectorAll("text, path:not([data-map-committee])")) {
      expect(el.closest('[pointer-events="none"]')).not.toBeNull();
    }
  });

  it("doesn't open an ED that the filters exclude, and says why", async () => {
    await renderMap({ matching: new Set([50001]) });
    await user.click(ed(50002));
    expect(onSelectCommittee).not.toHaveBeenCalled();
    expect(details()).toHaveTextContent("Doesn't match the filters");
  });

  it("shows seats and coverage by the pointer, and only while on an ED", async () => {
    await renderMap({ selectedCommitteeId: 1001 });
    fireEvent.pointerMove(ed(50002));
    expect(details()).toHaveTextContent("Greece LD 50 ED 21 of 4 seats filledLeader: Pat Doe");
    fireEvent.pointerMove(ed(1002));
    expect(details()).toHaveTextContent("No Leader");
    expect(openLine()).toHaveTextContent("Open: Rochester LD 1 ED 1");
    // Blank space inside the drawing.
    fireEvent.pointerMove(mainMap());
    expect(details()).toBeNull();
    expect(openLine()).toHaveTextContent("Open: Rochester LD 1 ED 1");
  });

  it("doesn't say 'No Leader' when coverage failed", async () => {
    await renderMap({ coverage: { status: "error" } });
    fireEvent.pointerMove(ed(1001));
    expect(details()).toHaveTextContent("Leader not loaded");
    expect(map()).toHaveTextContent("Leaders not loaded");
    expect(map()).not.toHaveTextContent("No Leader");
  });
});

describe("zoom buttons", () => {
  it("zooms to the open committee's town and out again, keeping focus on the map", async () => {
    const { rerender } = await renderMap({ selectedCommitteeId: 50001 });
    await user.click(screen.getByRole("button", { name: "Zoom to Greece" }));
    expect(onZoom).toHaveBeenLastCalledWith({ town: "GREECE", ld: null });
    expect(map()).toHaveFocus();
    expect(onSelectCommittee).not.toHaveBeenCalled();

    rerender(<TestMap selectedCommitteeId={50001} zoom={{ town: "GREECE", ld: null }} />);
    expect(screen.queryByRole("button", { name: "Zoom to Greece" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Zoom out to the county" }));
    expect(onZoom).toHaveBeenLastCalledWith({ town: null, ld: null });
  });

  it("steps out from an LD to its town", async () => {
    await renderMap({ zoom: { town: "ROCHESTER", ld: 1 } });
    await user.click(screen.getByRole("button", { name: "Zoom out to Rochester" }));
    expect(onZoom).toHaveBeenCalledWith({ town: "ROCHESTER", ld: null });
  });
});

describe("marking coverage", () => {
  const marked = () =>
    [...mainMap().querySelectorAll("[data-marked-area]")].map((p) => [
      p.getAttribute("data-marked-area"),
      p.hasAttribute("stroke-dasharray") ? "dashed" : "solid",
    ]);

  it("outlines areas with a Leader, solid, when those are rarer, at any zoom", async () => {
    const { rerender } = await renderMap();
    expect(marked()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Mark areas with a Leader (1 of 3)" }));
    expect(marked()).toEqual([["GREECE|50", "solid"]]);
    rerender(<TestMap zoom={{ town: "GREECE", ld: null }} matching={new Set()} />);
    expect(
      screen.getByRole("button", { name: "Mark areas with a Leader (1 of 3)" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(marked()).toEqual([["GREECE|50", "solid"]]);
  });

  it("outlines areas with no Leader, dashed, when those are rarer", async () => {
    await renderMap({
      coverage: covered(
        { cityTown: "GREECE", legDistrict: 50, state: "hasLeader", leaders: ["Pat Doe"] },
        { cityTown: "ROCHESTER", legDistrict: 1, state: "hasLeader", leaders: ["Sam Roe"] },
        { cityTown: "ROCHESTER", legDistrict: 2, state: "noLeader", leaders: [] },
      ),
    });
    await user.click(screen.getByRole("button", { name: "Mark areas with no Leader (1 of 3)" }));
    expect(marked()).toEqual([["ROCHESTER|2", "dashed"]]);
  });

  it.each([
    ["hasLeader", "hasLeader", "Every area has a Leader"],
    ["hasLeader", "leaderInvited", "Every area has a Leader or an open invite"],
    ["noLeader", "leaderInvited", "No area has a Leader yet"],
  ] as const)("says so in words with Greece %s and Rochester %s", async (greece, city, words) => {
    await renderMap({
      coverage: covered(
        { cityTown: "GREECE", legDistrict: 50, state: greece, leaders: [] },
        { cityTown: "ROCHESTER", legDistrict: 1, state: city, leaders: [] },
        { cityTown: "ROCHESTER", legDistrict: 2, state: city, leaders: [] },
      ),
    });
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Mark areas/ })).not.toBeInTheDocument();
  });
});

describe("when something is missing", () => {
  it("says no committees match, above the drawing", async () => {
    await renderMap({ matching: new Set() });
    const message = screen.getByText(/^No committees match\./);
    expect(
      message.compareDocumentPosition(mainMap()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The pane can be scrolled when a filter is typed.
    expect(message.closest('[role="status"]')).toHaveClass("sticky", "top-0");
  });

  it("says when the matches are all outside the zoom", async () => {
    await renderMap({ matching: new Set([1001]), zoom: { town: "GREECE", ld: null } });
    expect(screen.getByText("No committees match in Greece. 1 matches elsewhere.")).toBeInTheDocument();
  });

  it("counts and lists committees with no shape, and opens them", async () => {
    await renderMap({ rollups: [...ALL, UNDRAWN] });
    await user.click(screen.getByText("1 committee isn't on the map"));
    await user.click(screen.getByRole("button", { name: "Greece LD 50 ED 99" }));
    expect(onSelectCommittee).toHaveBeenCalledWith(50099);
  });

  it("offers Retry when the file doesn't load, and keeps focus", async () => {
    installFetchMock(async () => fetchJsonResponse({ error: "x" }, 500));
    render(<TestMap />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load the map. The List and the counts by town still work.");
    installFetchMock(async () => fetchJsonResponse(small));
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(mainMap()).toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(map()).toHaveFocus();
  });

  it("offers Retry when the file never arrives", async () => {
    jest.useFakeTimers();
    try {
      installFetchMock(() => new Promise(() => undefined));
      render(<TestMap />);
      expect(screen.getByText("Loading map…")).toBeInTheDocument();
      act(() => jest.advanceTimersByTime(BOUNDARY_FILE_TIMEOUT_MS));
      expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load the map.");
    } finally {
      jest.useRealTimers();
    }
  });

  it("loads the file once, however often the map comes back", async () => {
    (await renderMap()).unmount();
    await renderMap();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

it("numbers a town without LDs by ED alone beside LDs", async () => {
  fetchMock.mockImplementation(async () =>
    fetchJsonResponse({
      ...small,
      eds: { ...small.eds, "3": { ...small.eds["50001"], town: "WHEATLAND" } },
      towns: { ...small.towns, WHEATLAND: small.towns.GREECE },
      areas: { ...small.areas, "WHEATLAND|0": small.areas["GREECE|50"] },
    }),
  );
  await renderMap({
    rollups: [
      ...ALL,
      { ...rollup("WHEATLAND", 3, 0), legDistrict: -1 },
    ],
    outlinedEds: new Set([3, 1001]),
  });
  const names = [
    ...mainMap().querySelectorAll("[data-map-names] text"),
  ].map((t) => t.textContent);
  expect(names.sort()).toEqual(["1-1", "3"]);
});

it("draws the whole SVG map, with the reason, when streets are asked for without WebGL", async () => {
  await renderMap({ streetsFor: boundaryFile });
  expect(screen.getByText(/Showing the simple map/)).toBeInTheDocument();
  expect(mainMap().querySelectorAll("[data-map-committee]")).toHaveLength(ALL.length);
  expect(screen.getByRole("img", { name: "Rochester, enlarged" })).toBeInTheDocument();
  await user.click(ed(50001));
  expect(onSelectCommittee).toHaveBeenCalledWith(50001);
});
