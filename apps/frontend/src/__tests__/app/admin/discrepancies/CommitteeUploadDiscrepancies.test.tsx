/**
 * Discrepancies as list → detail: ED counts, the town filter, rows with no Voter ID,
 * accept / reject / undo, URL selection, and the phone's list ↔ detail switch.
 * `next/navigation` is backed by a small in-memory URL that `window.history` writes to.
 */
import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";

import { CommitteeUploadDiscrepancies } from "~/app/admin/discrepancies/CommitteeUploadDiscrepancies";
import { useIsDesktop } from "~/hooks/useIsDesktop";

const mockUrl = (() => {
  let params = new URLSearchParams();
  const listeners = new Set<() => void>();
  return {
    get: () => params,
    set(href: string) {
      params = new URL(href, "http://localhost").searchParams;
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
})();

jest.mock("next/navigation", () => {
  const { useSyncExternalStore } = jest.requireActual<typeof React>("react");
  return {
    usePathname: () => "/admin/discrepancies",
    useSearchParams: () =>
      useSyncExternalStore(mockUrl.subscribe, mockUrl.get, mockUrl.get),
  };
});
jest.mock("~/hooks/useIsDesktop", () => ({ useIsDesktop: jest.fn() }));
const mockToast = jest.fn();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

const committee = (
  id: number,
  cityTown: string,
  legDistrict: number,
  electionDistrict: number,
) => ({ id, cityTown, legDistrict, electionDistrict, termId: "t", ltedWeight: null });

const GREECE_10 = committee(1, "GREECE", 2, 10);
const GREECE_9 = committee(2, "GREECE", 2, 9);
const WEBSTER_1 = committee(3, "WEBSTER", 5, 1);
const PERINTON_4 = committee(4, "PERINTON", 6, 4);

const nameMismatch = (n: number) => ({
  name: { incoming: `UPLOADED ${n}`, existing: `SAVED ${n}` },
});
const voter = (n: number) => ({
  VRCNUM: `V${n}`,
  firstName: "ALEX",
  lastName: `SAMPLE${n}`,
});

const RESPONSE = {
  discrepanciesMap: [
    ["V1", { committee: GREECE_10, discrepancies: nameMismatch(1) }],
    ["V2", { committee: GREECE_10, discrepancies: nameMismatch(2) }],
    [
      "V3",
      {
        committee: GREECE_9,
        discrepancies: { "res zip": { incoming: "00001", existing: "" } },
      },
    ],
    ["V4", { committee: WEBSTER_1, discrepancies: nameMismatch(4) }],
    [
      "V5",
      {
        committee: PERINTON_4,
        discrepancies: {
          VRCNUM: {
            incoming: "V5",
            existing: "",
            fullRow: { name: "JORDAN MISSING", Add1: "1 EXAMPLE ST", Zip: "00000" },
          },
        },
      },
    ],
  ],
  recordsWithDiscrepancies: [voter(1), voter(2), voter(3), voter(4)],
};

const json = (body: unknown, status = 200) =>
  ({
    ok: status < 400,
    status,
    statusText: "",
    headers: new Headers({ "content-type": "application/json" }),
    json: () => Promise.resolve(body),
  }) as Response;

const fetchMock = jest.fn<Promise<Response>, [string, RequestInit?]>();
const originalFetch = global.fetch;

function serve(loaded: Response = json(RESPONSE)) {
  fetchMock.mockImplementation((url) =>
    Promise.resolve(
      url === "/api/committee/fetchLoaded"
        ? loaded
        : json({ success: true, committee: GREECE_10 }),
    ),
  );
}

const list = () =>
  screen.getByRole("complementary", { name: "EDs with discrepancies" });
const detail = () => screen.getByRole("region", { name: "Discrepancy detail" });
const row = (name: RegExp) => within(list()).getByRole("button", { name });
const rowNames = () =>
  within(list())
    .getAllByRole("button", { name: /to review|Done/ })
    .map((b) => b.textContent);

async function open(query = "") {
  mockUrl.set(`/admin/discrepancies${query}`);
  const user = userEvent.setup();
  render(<CommitteeUploadDiscrepancies />);
  await screen.findByRole("complementary", { name: "EDs with discrepancies" });
  return user;
}

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  voterName: string,
  item: string,
) {
  const tableRow = within(detail()).getByRole("row", {
    name: new RegExp(voterName),
  });
  await user.click(within(tableRow).getByRole("button", { name: "Actions" }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

beforeEach(() => {
  jest.spyOn(window.history, "pushState").mockImplementation((_s, _u, href) =>
    mockUrl.set(String(href)),
  );
  jest.spyOn(window.history, "replaceState").mockImplementation((_s, _u, href) =>
    mockUrl.set(String(href)),
  );
  jest.mocked(useIsDesktop).mockReturnValue(true);
  fetchMock.mockReset();
  mockToast.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  serve();
});

afterEach(() => {
  jest.restoreAllMocks();
  global.fetch = originalFetch;
});

describe("CommitteeUploadDiscrepancies", () => {
  it("lists EDs in number order with their counts, and rows with no Voter ID", async () => {
    await open();
    expect(rowNames()).toEqual([
      "No Voter ID in this system1 to review",
      "Greece ED 9LD 21 to review",
      "Greece ED 10LD 22 to review",
      "Webster ED 1LD 51 to review",
    ]);
    expect(
      screen.getByText("5 to review · 3 EDs · 1 with no Voter ID"),
    ).toBeInTheDocument();
    // Desktop opens the first ED, with a labelled field.
    expect(
      within(detail()).getByRole("heading", { name: "Greece · LD 2 · ED 9" }),
    ).toBeInTheDocument();
    expect(within(detail()).getByText("Zip Code")).toBeInTheDocument();
    expect(within(detail()).getByText("No value")).toBeInTheDocument();
  });

  it("filters both kinds of row by town and replaces the open ED", async () => {
    const user = await open("?committee=1");
    expect(within(detail()).getByText("ALEX SAMPLE1")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Town"), "WEBSTER");
    expect(rowNames()).toEqual(["Webster ED 1LD 51 to review"]);
    expect(within(detail()).getByText("ALEX SAMPLE4")).toBeInTheDocument();

    // A town whose only discrepancy has no Voter ID is still offered and reachable.
    await user.selectOptions(screen.getByLabelText("Town"), "PERINTON");
    expect(rowNames()).toEqual(["No Voter ID in this system1 to review"]);
    expect(within(detail()).getByText("JORDAN MISSING")).toBeInTheDocument();
  });

  it("shows the uploaded row for a voter who isn't in the system", async () => {
    const user = await open();
    await user.click(row(/No Voter ID/));
    const cells = within(detail()).getByRole("row", { name: /JORDAN MISSING/ });
    expect(cells).toHaveTextContent("ID V5");
    expect(cells).toHaveTextContent("PerintonLD 6 · ED 4");
    expect(cells).toHaveTextContent("1 EXAMPLE ST00000");
  });

  it("accepts, rejects and undoes, keeping the counts and decisions across EDs", async () => {
    const user = await open("?committee=1");
    await choose(user, "SAMPLE1", "Accept Discrepancy");
    expect(await screen.findByText(/^Accepted/)).toBeInTheDocument();
    expect(row(/Greece ED 10/)).toHaveTextContent("1 to review");

    await choose(user, "SAMPLE2", "Reject Due to Discrepancy");
    expect(await screen.findByText(/^Rejected/)).toBeInTheDocument();
    expect(row(/Greece ED 10/)).toHaveTextContent("Done");

    const bodies = fetchMock.mock.calls
      .filter(([url]) => url === "/api/admin/handleCommitteeDiscrepancy")
      .map(([, init]) => JSON.parse(init?.body as string) as unknown);
    expect(bodies).toEqual([
      { VRCNUM: "V1", accept: true },
      { VRCNUM: "V2", accept: false },
    ]);

    await user.click(row(/Webster ED 1/));
    await user.click(row(/Greece ED 10/));
    const rejected = within(detail()).getByRole("row", { name: /SAMPLE2/ });
    await user.click(within(rejected).getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(row(/Greece ED 10/)).toHaveTextContent("1 to review"),
    );
    expect(
      within(rejected).getByRole("button", { name: "Actions" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Accepted/)).toBeInTheDocument();
  });

  it("on a phone, shows the list first, then one ED, and Back returns focus to its row", async () => {
    jest.mocked(useIsDesktop).mockReturnValue(false);
    const user = await open();
    // The Admin sidebar needs the room at `md`, so the panes split at `lg`.
    expect(useIsDesktop).toHaveBeenCalledWith("lg");
    expect(list()).toHaveClass("flex");
    expect(detail()).toHaveClass("hidden", "lg:flex");

    await user.click(row(/Greece ED 10/));
    expect(window.history.pushState).toHaveBeenCalledTimes(1);
    expect(list()).toHaveClass("hidden");
    expect(
      within(detail()).getByRole("heading", { name: "Greece · LD 2 · ED 10" }),
    ).toHaveFocus();

    await user.click(
      screen.getByRole("button", { name: "Back to discrepancies" }),
    );
    expect(detail()).toHaveClass("hidden");
    expect(row(/Greece ED 10/)).toHaveFocus();
  });

  it("ignores a selection and town that aren't in the data", async () => {
    jest.mocked(useIsDesktop).mockReturnValue(false);
    await open("?committee=999&town=NOWHERE");
    expect(list()).toHaveClass("flex");
    expect(rowNames()).toHaveLength(4);
  });

  it("says so when there is nothing to review", async () => {
    serve(json({ discrepanciesMap: [], recordsWithDiscrepancies: [] }));
    render(<CommitteeUploadDiscrepancies />);
    expect(
      await screen.findByText("No discrepancies to review"),
    ).toBeInTheDocument();
  });

  it("offers a retry when loading fails", async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    serve(json({}, 500));
    mockUrl.set("/admin/discrepancies");
    const user = userEvent.setup();
    render(<CommitteeUploadDiscrepancies />);
    expect(await screen.findByRole("alert")).toHaveTextContent("(500)");
    serve();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("complementary", {
        name: "EDs with discrepancies",
      }),
    ).toBeInTheDocument();
  });
});

it("names committees without a district by their town and ED", async () => {
  const none = committee(5, "WHEATLAND", -1, 3);
  serve(
    json({
      discrepanciesMap: [
        ["V1", { committee: none, discrepancies: nameMismatch(1) }],
        [
          "V5",
          {
            committee: none,
            discrepancies: {
              VRCNUM: {
                incoming: "V5",
                existing: "",
                fullRow: { name: "JORDAN MISSING" },
              },
            },
          },
        ],
      ],
      recordsWithDiscrepancies: [voter(1)],
    }),
  );
  const user = await open();
  expect(rowNames()).toContain("Wheatland ED 31 to review");
  expect(
    within(detail()).getByRole("heading", { name: "Wheatland · ED 3" }),
  ).toBeInTheDocument();

  await user.click(row(/No Voter ID/));
  const cells = within(detail()).getByRole("row", { name: /JORDAN MISSING/ });
  expect(cells).toHaveTextContent("WheatlandED 3");
});

it.each([
  ["without a district", committee(5, "WHEATLAND", -1, 3), "WHEATLAND, ED: 3"],
  ["with one", GREECE_10, "GREECE, LD: 2, ED: 10"],
])("says which committee %s a member was added to", async (_case, added, name) => {
  fetchMock.mockImplementation((url) =>
    Promise.resolve(
      json(
        url === "/api/committee/fetchLoaded"
          ? RESPONSE
          : { success: true, committee: added },
      ),
    ),
  );
  const user = await open("?committee=1");
  await choose(user, "SAMPLE1", "Accept Discrepancy");
  await waitFor(() =>
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ description: `Added to committee ${name}` }),
    ),
  );
});
