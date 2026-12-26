import React, { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import { ReportsHub } from "~/components/reports/ReportsHub";
import { NewReportMenu } from "~/components/reports/NewReportMenu";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { toast } from "~/components/ui/use-toast";
import { hasPrivilegeFor } from "~/lib/utils";
import type { HubReport, ReportsHubData } from "~/lib/reportsHub";
import type { ReportsHubQuery } from "~/lib/validations/reports";

// The real GlobalContext module pulls in next-auth's useSession, which is not
// transformed under jest; mock it down to a bare context like other UI tests do.
jest.mock("~/components/providers/GlobalContext", () => ({
  GlobalContext: React.createContext({
    actingPrivilege: "ReadAccess",
    setActingPrivilege: () => undefined,
  }),
}));

// Next's hook updates on replaceState, links and Back; here, a render reads the
// URL, or `mockLaggingSearch` while a test holds the hook behind it.
let mockLaggingSearch: string | null = null;
jest.mock("next/navigation", () => ({
  useSearchParams: () => {
    const search = mockLaggingSearch ?? window.location.search;
    return React.useMemo(() => new URLSearchParams(search), [search]);
  },
}));

jest.mock("~/components/ui/use-toast", () => ({ toast: jest.fn() }));

const mockCapture = jest.fn<void, unknown[]>();
jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: (...args: unknown[]) => mockCapture(...args) },
}));

const PRIVILEGE_ORDER = [
  PrivilegeLevel.Developer,
  PrivilegeLevel.Admin,
  PrivilegeLevel.Leader,
  PrivilegeLevel.RequestAccess,
  PrivilegeLevel.ReadAccess,
];

function report(overrides: Partial<HubReport>): HubReport {
  return {
    id: "r",
    title: "Vacancy Report - November 18, 2026",
    reportType: "VacancyReport",
    status: "COMPLETED",
    fileType: "PDF",
    hasFile: true,
    public: false,
    mine: true,
    author: null,
    requestedAt: "2026-11-18T15:00:00.000Z",
    importStats: null,
    lost: false,
    refusal: null,
    options: null,
    ...overrides,
  };
}

function hubData(overrides: Partial<ReportsHubData> = {}): ReportsHubData {
  return {
    filter: "all",
    pinned: [],
    reports: [],
    page: 1,
    pageSize: 25,
    totalPages: 1,
    reportCount: 0,
    jobsSignature: "|0",
    runningIds: [],
    counts: { total: 0, running: 0, failed: 0 },
    ...overrides,
  };
}

/** The hub as the page renders it; by default `initial` is the page asked for. */
function Hub({
  initial,
  requested = initial,
}: {
  initial: ReportsHubData;
  requested?: ReportsHubQuery;
}) {
  return <ReportsHub initial={initial} requested={requested} />;
}

function withPrivilege(actingPrivilege: PrivilegeLevel, node: React.ReactNode) {
  return (
    <GlobalContext.Provider
      value={{ actingPrivilege, setActingPrivilege: jest.fn() }}
    >
      {node}
    </GlobalContext.Provider>
  );
}

beforeEach(() => {
  // The hub writes its filter and page to the URL, and reads them on mount.
  window.history.replaceState(null, "", "/reports");
  mockLaggingSearch = null;
  mockCapture.mockReset();
  jest.mocked(toast).mockReset();
  jest.mocked(hasPrivilegeFor).mockImplementation((user, required) => {
    const userIdx = PRIVILEGE_ORDER.indexOf(user);
    const requiredIdx = PRIVILEGE_ORDER.indexOf(required);
    if (userIdx === -1 || requiredIdx === -1) return false;
    return userIdx <= requiredIdx;
  });
  global.fetch = jest.fn(() => new Promise<Response>(() => undefined));
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("ReportsHub rows", () => {
  const data = hubData({
    pinned: [
      report({
        id: "running",
        title: "Sign-In Sheet - November 21, 2026",
        reportType: "SignInSheet",
        status: "PROCESSING",
        fileType: null,
        hasFile: false,
      }),
      report({
        id: "failed",
        title: null,
        reportType: "ChangesReport",
        status: "FAILED",
        fileType: null,
        hasFile: false,
      }),
    ],
    reports: [
      report({ id: "done" }),
      report({
        id: "shared",
        title: "Countywide roster",
        reportType: "CommitteeReport",
        mine: false,
        public: true,
        author: "Pat Admin",
        fileType: "XLSX",
      }),
    ],
    reportCount: 2,
    jobsSignature: "running|1",
    runningIds: ["running"],
    counts: { total: 4, running: 1, failed: 1 },
  });

  it("shows the counts, the pinned jobs and the finished reports in one list", () => {
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));

    expect(
      screen.getByRole("heading", { level: 1, name: "Reports" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("4 reports · 1 generating · 1 failed"),
    ).toBeInTheDocument();
    const rows = within(
      screen.getByRole("list", { name: "Reports" }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    expect(within(rows[0]!).getByText("Generating…")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Failed")).toBeInTheDocument();
    expect(
      within(rows[1]!).getByText("Untitled Changes Report"),
    ).toBeInTheDocument();
  });

  it("drops the date suffix from the title", () => {
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));

    expect(
      screen.getByTitle("Vacancy Report - November 18, 2026"),
    ).toHaveTextContent(/^Vacancy Report$/);
  });

  it("offers no download until the file's type is known, nor without a stored file", () => {
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub
          initial={hubData({
            reports: [
              report({ id: "untyped", fileType: null }),
              report({ id: "file-less", hasFile: false }),
            ],
          })}
        />,
      ),
    );

    expect(
      screen.queryByRole("link", { name: /^(Download|Open|Vacancy)/ }),
    ).not.toBeInTheDocument();
  });

  it("opens a PDF in a new tab from its title and its button", async () => {
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));

    const links = [
      screen.getByRole("link", { name: "Vacancy Report" }),
      screen.getByRole("link", {
        name: "Open Vacancy Report - November 18, 2026",
      }),
    ];
    for (const link of links) {
      expect(link).toHaveAttribute(
        "href",
        "/api/reports/done/file?disposition=inline",
      );
      expect(link).toHaveAttribute("target", "_blank");
      link.addEventListener("click", (event) => event.preventDefault());
      mockCapture.mockReset();
      await userEvent.click(link);
      expect(mockCapture).toHaveBeenCalledWith(
        "report_downloaded",
        expect.objectContaining({ via: "view" }),
      );
    }
  });

  it("downloads a PDF from its menu", async () => {
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));
    await userEvent.click(
      screen.getByRole("button", {
        name: "More actions for Vacancy Report - November 18, 2026",
      }),
    );
    const item = screen.getByRole("menuitem", { name: "Download" });
    expect(item).toHaveAttribute("href", "/api/reports/done/file");
    // On window, after the menu's own handlers, which skip a prevented click.
    window.addEventListener("click", (event) => event.preventDefault(), {
      once: true,
    });
    await userEvent.click(item);

    expect(mockCapture).toHaveBeenCalledWith(
      "report_downloaded",
      expect.objectContaining({ via: "download" }),
    );
  });

  it.each([
    ["repeats voters we have and updates none", 5, 0, true],
    ["updates some", 5, 1, false],
    ["creates every voter in the file", 10, 0, false],
  ])(
    "marks an import that %s",
    (_name, recordsCreated, recordsUpdated, marked) => {
      const imports = hubData({
        reports: [
          report({
            reportType: "VoterImport",
            fileType: null,
            hasFile: false,
            importStats: {
              recordsProcessed: 10,
              recordsCreated,
              recordsUpdated,
              dropdownsUpdated: true,
            },
          }),
        ],
      });
      render(withPrivilege(PrivilegeLevel.Admin, <Hub initial={imports} />));

      expect(screen.queryAllByText("No voters updated")).toHaveLength(
        marked ? 1 : 0,
      );
      expect(screen.getByText("10 records")).toBeInTheDocument();
    },
  );

  it("marks PDFs blue, spreadsheets green and other files gray", () => {
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub
          initial={hubData({
            reports: [
              report({ id: "pdf" }),
              report({ id: "xlsx", fileType: "XLSX" }),
              report({ id: "txt", fileType: "TXT" }),
            ],
          })}
        />,
      ),
    );
    const icons = screen
      .getAllByRole("listitem")
      .map((row) => row.querySelector("svg"));
    expect(icons[0]).toHaveClass("text-blue-600");
    expect(icons[1]).toHaveClass("text-emerald-600");
    expect(icons[2]).toHaveClass("text-muted-foreground");
  });

  it("names the file type for screen readers only", () => {
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub
          initial={hubData({
            reports: [
              report({ id: "pdf" }),
              report({ id: "xlsx", fileType: "XLSX" }),
            ],
          })}
        />,
      ),
    );
    expect(screen.getByText("PDF")).toHaveClass("sr-only");
    expect(screen.getByText("XLSX")).toHaveClass("sr-only");
  });

  // Each width has its own copy of the type, and CSS shows one at a time.
  const typeCopies = (row: HTMLElement, label: string) => {
    const copies = within(row)
      .getAllByText(label)
      .filter((el) => !el.hasAttribute("title"));
    return {
      phone: copies.filter((el) => el.matches(".md\\:hidden")).length,
      underName: copies.filter((el) => el.matches(".md\\:block.lg\\:hidden"))
        .length,
      column: copies.filter((el) => el.matches(".hidden.lg\\:block")).length,
    };
  };

  it.each([
    ["a custom title", { title: "LD 17 vacancies" }],
    ["a title that repeats it", { title: "Vacancy Report" }],
    ["no title", { title: null }],
    [
      "a failed job",
      { status: "FAILED", fileType: null, hasFile: false } as const,
    ],
  ])("shows the type at every width on a row with %s", (_name, overrides) => {
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub initial={hubData({ reports: [report(overrides)] })} />,
      ),
    );
    expect(typeCopies(screen.getByRole("listitem"), "Vacancy Report")).toEqual({
      phone: 1,
      underName: 1,
      column: 1,
    });
  });

  it("shows the author instead of the type on phones for other people's reports", () => {
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));

    const row = screen.getByText("Countywide roster").closest("li")!;
    expect(typeCopies(row, "Committee Roster")).toEqual({
      phone: 0,
      underName: 1,
      column: 1,
    });
    expect(
      within(row)
        .getAllByText("by Pat Admin")
        .filter((el) => el.matches(".md\\:hidden")),
    ).toHaveLength(1);
  });

  it("says why the report server refused a job", () => {
    const data = hubData({
      pinned: [
        report({
          reportType: "VoterImport",
          status: "FAILED",
          refusal: "2026 entry 1 is older than the latest import.",
        }),
      ],
    });
    render(withPrivilege(PrivilegeLevel.Admin, <Hub initial={data} />));

    expect(
      screen.getByText("2026 entry 1 is older than the latest import."),
    ).toBeInTheDocument();
  });

  it("says what happened to a lost report, and differently for an import", () => {
    const failed = {
      status: "FAILED",
      fileType: null,
      hasFile: false,
    } as const;
    render(
      withPrivilege(
        PrivilegeLevel.Admin,
        <Hub
          initial={{
            ...data,
            pinned: [
              report({ id: "lost", ...failed, lost: true }),
              report({
                id: "lost-import",
                ...failed,
                lost: true,
                reportType: "VoterImport",
              }),
              report({ id: "errored", ...failed }),
            ],
            reports: [],
          }}
        />,
      ),
    );
    const rows = within(
      screen.getByRole("list", { name: "Reports" }),
    ).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(
      "This report didn't finish. Please try again.",
    );
    expect(rows[1]).toHaveTextContent(
      "part of the file may already be saved. Please import the file again.",
    );
    expect(rows[2]).not.toHaveTextContent("didn't finish");
  });

  it("offers Open form on a failed job with no saved options, opening the drawer", async () => {
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));

    expect(
      screen.queryByRole("button", { name: /Try again|Edit options/ }),
    ).not.toBeInTheDocument();
    const openForm = screen.getByRole("button", { name: /Open form/ });
    await userEvent.click(openForm);

    expect(
      screen.getByRole("dialog", { name: "Changes Report" }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(openForm).toHaveFocus();
  });

  it.each([
    ["VoterImport", "/admin/voter-import"],
    ["DesignatedPetition", "/petitions"],
    ["VoterList", "/voter-list-reports"],
  ] as const)("links a failed %s to its form", (reportType, href) => {
    const failed = report({ reportType, status: "FAILED", hasFile: false });
    render(
      withPrivilege(
        PrivilegeLevel.Admin,
        <Hub initial={hubData({ pinned: [failed] })} />,
      ),
    );
    expect(screen.getByRole("link", { name: /Open form/ })).toHaveAttribute(
      "href",
      href,
    );
  });

  it("marks other people's public reports and gives them no rename or delete", async () => {
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));

    const row = screen.getByText("Countywide roster").closest("li")!;
    expect(within(row).getByText("Public")).toBeInTheDocument();
    expect(within(row).getAllByText("by Pat Admin").length).toBeGreaterThan(0);
    // An XLSX's one action is the row's button, and it isn't the user's: no menu.
    expect(
      within(row).queryByRole("button", { name: /More actions/ }),
    ).not.toBeInTheDocument();
  });

  it("downloads through the file route and records it with the report's type and format", async () => {
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));
    const link = screen.getByRole("link", {
      name: "Download Countywide roster",
    });
    expect(link).toHaveAttribute("href", "/api/reports/shared/file");
    expect(
      screen.getByRole("link", { name: "Countywide roster" }),
    ).toHaveAttribute("href", "/api/reports/shared/file");
    // jsdom can't navigate; the click is only for the analytics event.
    link.addEventListener("click", (event) => event.preventDefault());

    await userEvent.click(link);

    expect(mockCapture).toHaveBeenCalledWith("report_downloaded", {
      report_type: "CommitteeReport",
      format: "xlsx",
      via: "download",
      ms_since_request: expect.any(Number) as unknown,
    });
  });

  function statusResponse(signature: string) {
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ signature, running: 0, failed: 0 }),
    } as Response);
  }

  /** A GET /api/reports answer with one report on the page. */
  function listResponse(overrides: Partial<ReportsHubData>) {
    return Promise.resolve({
      ok: true,
      json: () =>
        Promise.resolve(
          hubData({ reports: [report({ id: "loaded" })], ...overrides }),
        ),
    } as Response);
  }

  // The interval and visibility rules are tested in hooks/useReportJobsPoll.test.ts.
  it("reloads the list when a running job finishes", async () => {
    jest.useFakeTimers();
    jest
      .mocked(global.fetch)
      .mockImplementation((url) =>
        url === "/api/reports/status"
          ? statusResponse("|1")
          : new Promise<Response>(() => undefined),
      );
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });

    expect(global.fetch).toHaveBeenCalledWith("/api/reports?filter=all&page=1");
  });

  it("points to the failed jobs that All doesn't pin", async () => {
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub
          initial={{ ...data, counts: { total: 9, running: 1, failed: 6 } }}
        />,
      ),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "5 more failed reports" }),
    );

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/reports?filter=failed&page=1",
    );
  });

  it("labels the pager by what the filter lists", () => {
    const failedRow = data.pinned.find((r) => r.status === "FAILED")!;
    const page = {
      reports: [failedRow],
      pinned: [],
      page: 1,
      pageSize: 25,
      totalPages: 3,
      reportCount: 60,
    };
    window.history.replaceState(null, "", "/reports?filter=failed");
    const { rerender } = render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub initial={hubData({ ...page, filter: "failed" })} />,
      ),
    );
    expect(screen.getByText("1–1 of 60 failed")).toBeInTheDocument();

    window.history.replaceState(null, "", "/reports");
    rerender(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub key="all" initial={hubData({ ...page, filter: "all" })} />,
      ),
    );
    expect(screen.getByText("1–1 of 60 finished")).toBeInTheDocument();
  });

  it("asks the API for the chosen filter", async () => {
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));

    await userEvent.click(screen.getByRole("button", { name: /Failed/ }));

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/reports?filter=failed&page=1",
    );
    expect(screen.getByRole("button", { name: /Failed/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("follows a navigation to /reports while mounted, and drops the old filter's request", async () => {
    let answerMine: (response: Response) => void = () => undefined;
    jest.mocked(global.fetch).mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          answerMine = resolve;
        }),
    );
    const { rerender } = render(
      withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />),
    );
    await userEvent.click(screen.getByRole("button", { name: "Mine" }));
    expect(screen.getByRole("button", { name: "Mine" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // The header's Reports link: the server sends All, page 1 again, as new data.
    window.history.replaceState(null, "", "/reports");
    rerender(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub
          initial={hubData({
            reports: [report({ id: "fresh", title: "Fresh from the server" })],
          })}
        />,
      ),
    );

    const expectAll = () => {
      expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByText("Fresh from the server")).toBeInTheDocument();
      expect(
        screen.getByRole("list", { name: "Reports" }).parentElement,
      ).toHaveAttribute("aria-busy", "false");
    };
    expectAll();

    await act(async () => {
      answerMine({
        ok: true,
        json: () =>
          Promise.resolve(
            hubData({
              filter: "mine",
              reports: [report({ id: "stale", title: "Stale" })],
            }),
          ),
      } as Response);
    });
    expectAll();
    expect(screen.queryByText("Stale")).not.toBeInTheDocument();
  });

  it("follows the URL when Back restores older data than it", () => {
    window.history.replaceState(null, "", "/reports?filter=mine&page=2");
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));

    expect(screen.getByRole("button", { name: "Mine" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/reports?filter=mine&page=2",
    );
  });

  it("follows the URL on Back between two views of the mounted page", () => {
    const hub = withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />);
    const { rerender } = render(hub);

    // The router keeps the page, and the same `initial`; only the URL changes.
    window.history.replaceState(null, "", "/reports?filter=mine");
    rerender(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));

    expect(screen.getByRole("button", { name: "Mine" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/reports?filter=mine&page=1",
    );
  });

  it("loads the server's original view again when Back returns to it from another", async () => {
    const hub = () =>
      withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />);
    const { rerender } = render(hub());
    await userEvent.click(screen.getByRole("button", { name: "Mine" }));

    window.history.replaceState(null, "", "/reports");
    rerender(hub());

    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(global.fetch).toHaveBeenLastCalledWith(
      "/api/reports?filter=all&page=1",
    );
  });

  it("keeps the last page the server sent for a page past the end", () => {
    window.history.replaceState(null, "", "/reports?page=99");
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub
          initial={{ ...data, page: 3, totalPages: 3 }}
          requested={{ filter: "all", page: 99 }}
        />,
      ),
    );

    expect(screen.getByRole("button", { name: "Older" })).toBeDisabled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("loads the URL's page when Back restores data from before that page existed", async () => {
    jest
      .mocked(global.fetch)
      .mockImplementation(() =>
        listResponse({ page: 2, totalPages: 2, reportCount: 26 }),
      );
    window.history.replaceState(null, "", "/reports?page=2");
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub initial={{ ...data, page: 1, totalPages: 1 }} />,
      ),
    );

    expect(await screen.findByText("26–26 of 26 finished")).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith("/api/reports?filter=all&page=2");
  });

  describe("when the list shrank below the page asked for", () => {
    /** On page 2 of 3, click Older; returns a way to answer with page 2 of 2. */
    async function clickOlder() {
      let answer: (response: Promise<Response>) => void = () => undefined;
      jest.mocked(global.fetch).mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      );
      window.history.replaceState(null, "", "/reports?page=2");
      render(
        withPrivilege(
          PrivilegeLevel.Leader,
          <Hub
            initial={{ ...data, page: 2, totalPages: 3, reportCount: 51 }}
          />,
        ),
      );
      await userEvent.click(screen.getByRole("button", { name: "Older" }));
      expect(window.location.search).toBe("?page=3");
      return () =>
        act(async () => {
          answer(listResponse({ page: 2, totalPages: 2, reportCount: 26 }));
        });
    }

    it("puts the page shown in the URL", async () => {
      const answerWithLastPage = await clickOlder();
      await answerWithLastPage();

      expect(screen.getByText("26–26 of 26 finished")).toBeInTheDocument();
      expect(window.location.search).toBe("?page=2");
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it("keeps Next's history state, so a link click still loading isn't cancelled", async () => {
      const answerWithLastPage = await clickOlder();
      // Next marks its own entries with __NA, and ignores a replaceState that has it.
      window.history.replaceState({ __NA: true }, "");
      await answerWithLastPage();

      expect(window.location.search).toBe("?page=2");
      expect(window.history.state).toEqual({ __NA: true });
    });

    it("leaves the URL alone if Back changed it meanwhile", async () => {
      const answerWithLastPage = await clickOlder();
      window.history.replaceState(null, "", "/committees");
      await answerWithLastPage();

      expect(window.location.pathname + window.location.search).toBe(
        "/committees",
      );
    });
  });

  it("ignores search params that lag behind quick chip clicks", async () => {
    mockLaggingSearch = "";
    const hub = () =>
      withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />);
    const { rerender } = render(hub());
    await userEvent.click(screen.getByRole("button", { name: "Mine" }));
    await userEvent.click(screen.getByRole("button", { name: "Public" }));

    // The hook catches up with the first click only.
    mockLaggingSearch = "?filter=mine";
    rerender(hub());

    expect(screen.getByRole("button", { name: "Public" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch).toHaveBeenLastCalledWith(
      "/api/reports?filter=public&page=1",
    );
  });

  describe("when a background reload fails", () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.spyOn(console, "error").mockImplementation(() => undefined);
    });

    const poll = () =>
      act(async () => {
        jest.advanceTimersByTime(5000);
      });

    it("shows the error if the reload replaced the user's filter change", async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const lists = [
        new Promise<Response>(() => undefined), // the chip's, still in flight
        Promise.resolve({ ok: false, status: 500 } as Response),
      ];
      jest
        .mocked(global.fetch)
        .mockImplementation((url) =>
          url === "/api/reports/status" ? statusResponse("|1") : lists.shift()!,
        );
      render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));
      await user.click(screen.getByRole("button", { name: "Mine" }));
      await poll();

      expect(lists).toHaveLength(0);
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't load reports",
      );
      expect(
        screen.queryByRole("list", { name: "Reports" }),
      ).not.toBeInTheDocument();
    });

    it("keeps the list if a navigation dropped the user's request", async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const lists = [
        new Promise<Response>(() => undefined), // the chip's, never answered
        Promise.resolve({ ok: false, status: 500 } as Response),
      ];
      jest
        .mocked(global.fetch)
        .mockImplementation((url) =>
          url === "/api/reports/status" ? statusResponse("|1") : lists.shift()!,
        );
      const { rerender } = render(
        withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />),
      );
      await user.click(screen.getByRole("button", { name: "Mine" }));
      window.history.replaceState(null, "", "/reports");
      rerender(
        withPrivilege(PrivilegeLevel.Leader, <Hub initial={{ ...data }} />),
      );
      await poll();

      expect(lists).toHaveLength(0);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("list", { name: "Reports" })).toBeInTheDocument();
    });

    it("keeps the list if the user's last request was already answered", async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const lists = [
        listResponse({
          filter: "mine",
          counts: { total: 1, running: 1, failed: 0 },
        }),
        Promise.resolve({ ok: false, status: 500 } as Response),
      ];
      jest
        .mocked(global.fetch)
        .mockImplementation((url) =>
          url === "/api/reports/status" ? statusResponse("|1") : lists.shift()!,
        );
      render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));
      await user.click(screen.getByRole("button", { name: "Mine" }));
      await poll();

      expect(lists).toHaveLength(0);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("list", { name: "Reports" })).toBeInTheDocument();
    });
  });

  it("doesn't load again when the URL matches the server's data", () => {
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={data} />));

    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("hides the Failed chip while nothing failed, unless it's the filter", () => {
    const nothingFailed = hubData({
      reports: [report({})],
      counts: { total: 1, running: 0, failed: 0 },
    });
    const { unmount } = render(
      withPrivilege(PrivilegeLevel.Leader, <Hub initial={nothingFailed} />),
    );
    expect(
      screen.queryByRole("button", { name: "Failed" }),
    ).not.toBeInTheDocument();
    unmount();

    window.history.replaceState(null, "", "/reports?filter=failed");
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub initial={{ ...nothingFailed, filter: "failed", reports: [] }} />,
      ),
    );
    expect(screen.getByRole("button", { name: "Failed" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("offers Show all reports under another empty filter", async () => {
    window.history.replaceState(null, "", "/reports?filter=public");
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub
          initial={hubData({
            filter: "public",
            counts: { total: 3, running: 0, failed: 0 },
          })}
        />,
      ),
    );
    expect(screen.getByText("No public reports")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Show all reports" }),
    );
    expect(global.fetch).toHaveBeenCalledWith("/api/reports?filter=all&page=1");
    // The button goes away with the empty list.
    expect(screen.getByRole("button", { name: "All" })).toHaveFocus();
  });

  describe("with no reports at all", () => {
    const cards = () =>
      within(screen.getByRole("list", { name: "Report types" }))
        .getAllByRole("button")
        .map((card) => card.querySelector("span")?.textContent);

    it("offers report types instead of the chips and the count", () => {
      render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={hubData()} />));

      expect(cards()).toHaveLength(4);
      expect(cards()).toContain("Committee Roster");
      expect(
        screen.getAllByRole("button", { name: /New report/ }),
      ).toHaveLength(1);
      expect(screen.queryByText(/0 reports/)).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "All" }),
      ).not.toBeInTheDocument();
    });

    it("offers only the types the acting privilege may make", () => {
      render(
        withPrivilege(PrivilegeLevel.ReadAccess, <Hub initial={hubData()} />),
      );
      expect(screen.getByText("No reports yet")).toBeInTheDocument();
      expect(
        screen.queryByRole("list", { name: "Report types" }),
      ).not.toBeInTheDocument();
    });

    it("opens a card's report in the drawer, and focus returns to the card", async () => {
      render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={hubData()} />));
      const card = screen.getByRole("button", { name: /Committee Roster/ });

      await userEvent.click(card);

      expect(
        screen.getByRole("dialog", { name: "Committee Roster" }),
      ).toBeInTheDocument();
      await userEvent.keyboard("{Escape}");
      expect(card).toHaveFocus();
    });
  });
});

describe("ReportsHub row actions", () => {
  const initial = hubData({
    reports: [
      report({ id: "done", title: "Vacancy Report - November 18, 2026" }),
    ],
    reportCount: 1,
    counts: { total: 1, running: 0, failed: 0 },
  });

  /** A JSON answer, as useApiMutation reads it. */
  function jsonResponse(ok: boolean, status = ok ? 200 : 500) {
    return Promise.resolve({
      ok,
      status,
      statusText: "",
      headers: { get: () => "application/json" },
      json: () => Promise.resolve(ok ? {} : { error: "Internal Server Error" }),
    } as unknown as Response);
  }

  function okFetch() {
    jest
      .mocked(global.fetch)
      .mockImplementation((url) =>
        String(url).startsWith("/api/reports/")
          ? jsonResponse(true)
          : new Promise<Response>(() => undefined),
      );
  }

  async function openMenu() {
    await userEvent.click(
      screen.getByRole("button", {
        name: "More actions for Vacancy Report - November 18, 2026",
      }),
    );
  }

  describe("rename in place", () => {
    const MENU = "More actions for Vacancy Report - November 18, 2026";
    const FIELD = "New name for Vacancy Report - November 18, 2026";
    const twoRows = hubData({
      reports: [
        report({ id: "done" }),
        report({ id: "other", title: "Sign-in sheets" }),
      ],
      reportCount: 2,
      counts: { total: 2, running: 0, failed: 0 },
    });

    const field = (name: string | RegExp = FIELD) =>
      screen.getByRole<HTMLInputElement>("textbox", { name });
    const noField = () =>
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    const patches = () =>
      jest
        .mocked(global.fetch)
        .mock.calls.filter(([, init]) => init?.method === "PATCH");

    async function startRename(menu = MENU) {
      await userEvent.click(screen.getByRole("button", { name: menu }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    }

    /** Holds saves and list loads until the test answers them. */
    function holdFetch() {
      const held = {
        saves: [] as ((ok: boolean) => Promise<void>)[],
        lists: [] as ((rows: HubReport[]) => Promise<void>)[],
      };
      jest.mocked(global.fetch).mockImplementation(
        (url) =>
          new Promise<Response>((resolve) => {
            if (String(url).startsWith("/api/reports/")) {
              held.saves.push((ok) =>
                act(async () => resolve(await jsonResponse(ok))),
              );
            } else {
              held.lists.push((rows) =>
                act(async () =>
                  resolve({
                    ok: true,
                    json: () => Promise.resolve({ ...twoRows, reports: rows }),
                  } as Response),
                ),
              );
            }
          }),
      );
      return held;
    }

    function renderHub(initialData = twoRows) {
      return render(
        withPrivilege(PrivilegeLevel.Admin, <Hub initial={initialData} />),
      );
    }

    beforeEach(() => {
      jest.spyOn(console, "error").mockImplementation(() => undefined);
    });

    it("starts with the short name selected and the cursor in it", async () => {
      renderHub();
      await startRename();

      expect(field()).toHaveValue("Vacancy Report");
      expect(field()).toHaveFocus();
      expect(field().selectionStart).toBe(0);
      expect(field().selectionEnd).toBe("Vacancy Report".length);
    });

    it("works by keyboard alone, from the menu to the save", async () => {
      const held = holdFetch();
      renderHub();
      screen.getByRole("button", { name: MENU }).focus();
      // Download, then Rename.
      await userEvent.keyboard("{Enter}{ArrowDown}{Enter}");
      expect(field()).toHaveFocus();
      await userEvent.keyboard("LD 17 vacancies{Enter}");

      expect(held.saves).toHaveLength(1);
    });

    it("starts from the row's pencil too", async () => {
      renderHub();
      await userEvent.click(screen.getAllByTitle("Rename")[0]!);

      expect(field()).toHaveFocus();
    });

    it("shows the new name at once, saves it and returns focus to the menu", async () => {
      const held = holdFetch();
      renderHub();
      await startRename();
      await userEvent.keyboard("  LD 17 vacancies {Enter}");

      noField();
      expect(screen.getByText("LD 17 vacancies")).toBeInTheDocument();
      expect(
        screen.getByRole("button", {
          name: "More actions for LD 17 vacancies",
        }),
      ).toHaveFocus();
      expect(patches()).toEqual([
        [
          "/api/reports/done",
          expect.objectContaining({
            body: JSON.stringify({ title: "LD 17 vacancies" }),
            // useApiMutation's timeout, so a hung save ends as a failure.
            signal: expect.any(AbortSignal) as unknown,
          }),
        ],
      ]);

      await held.saves[0]!(true);
      expect(held.lists).toHaveLength(1);
      expect(screen.getByText("LD 17 vacancies")).toBeInTheDocument();
    });

    it.each([
      ["Escape", () => userEvent.keyboard("Other{Escape}")],
      [
        "Cancel",
        async () => {
          await userEvent.keyboard("Other");
          await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
        },
      ],
      ["an unchanged name", () => userEvent.keyboard("{Enter}")],
    ])("saves nothing on %s", async (_, end) => {
      renderHub();
      await startRename();
      await end();

      noField();
      expect(
        screen.getByRole("link", { name: "Vacancy Report" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: MENU })).toHaveFocus();
      expect(patches()).toEqual([]);
    });

    it("cancels on Escape from the Save button too", async () => {
      renderHub();
      await startRename();
      await userEvent.tab();
      expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();
      await userEvent.keyboard("{Escape}");

      noField();
      expect(screen.getByRole("button", { name: MENU })).toHaveFocus();
    });

    it("marks the row being renamed, also without focus in the input", async () => {
      renderHub();
      await startRename();
      await userEvent.click(screen.getByRole("heading", { level: 1 }));

      const [row, otherRow] = screen.getAllByRole("listitem");
      expect(row).toHaveClass("bg-slate-100");
      expect(row!.querySelector("svg")).toHaveClass("lucide-pencil");
      expect(otherRow).not.toHaveClass("bg-slate-100");
    });

    it("doesn't save a blank name", async () => {
      renderHub();
      await startRename();
      await userEvent.clear(field());
      await userEvent.type(field(), "   {Enter}");

      expect(field()).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
      expect(patches()).toEqual([]);
    });

    it("starts an untitled report empty, with its name as the placeholder", async () => {
      renderHub(hubData({ ...twoRows, reports: [report({ title: null })] }));
      await startRename("More actions for Untitled Vacancy Report");

      const input = field("New name for Untitled Vacancy Report");
      expect(input).toHaveValue("");
      expect(input).toHaveAttribute("placeholder", "Untitled Vacancy Report");
    });

    it("keeps the text on a click elsewhere", async () => {
      renderHub();
      await startRename();
      await userEvent.keyboard("Draft");
      await userEvent.click(screen.getByRole("heading", { level: 1 }));

      expect(field()).not.toHaveFocus();
      expect(field()).toHaveValue("Draft");
      expect(patches()).toEqual([]);
    });

    it.each([
      ["isComposing", { isComposing: true }],
      ["keyCode 229, as Safari ends a composition", { keyCode: 229 }],
    ])("ignores Enter and Escape with %s", async (_, init) => {
      renderHub();
      await startRename();
      await userEvent.keyboard("Draft");
      fireEvent.keyDown(field(), { key: "Escape", ...init });
      // Not prevented, the browser would submit the form.
      const enterGoesThrough = fireEvent.keyDown(field(), {
        key: "Enter",
        ...init,
      });

      expect(enterGoesThrough).toBe(false);
      expect(field()).toHaveValue("Draft");
      expect(patches()).toEqual([]);
    });

    it("brings back the old name and reopens the input if the save fails", async () => {
      const held = holdFetch();
      renderHub();
      await startRename();
      await userEvent.keyboard("LD 17 vacancies{Enter}");
      await held.saves[0]!(false);

      // Its accessible name has the old name: the row is back to it.
      expect(field()).toHaveValue("LD 17 vacancies");
      expect(field()).toHaveFocus();
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          variant: "destructive",
          description: '"LD 17 vacancies" wasn\'t saved.',
        }),
      );
    });

    it("leaves another row's rename alone if a save fails meanwhile", async () => {
      const held = holdFetch();
      renderHub();
      await startRename();
      await userEvent.keyboard("LD 17 vacancies{Enter}");
      await startRename("More actions for Sign-in sheets");
      await userEvent.keyboard("June");
      await held.saves[0]!(false);

      expect(screen.getAllByRole("textbox")).toHaveLength(1);
      expect(field("New name for Sign-in sheets")).toHaveValue("June");
      expect(field("New name for Sign-in sheets")).toHaveFocus();
      expect(
        screen.getByRole("link", { name: "Vacancy Report" }),
      ).toBeInTheDocument();
      expect(toast).toHaveBeenCalled();
    });

    it("doesn't bring back a failed name over a newer one for the same report", async () => {
      const held = holdFetch();
      renderHub();
      await startRename();
      await userEvent.keyboard("First{Enter}");
      await startRename("More actions for First");
      await userEvent.keyboard("Second{Enter}");
      await held.saves[0]!(false);

      noField();
      expect(screen.getByRole("link", { name: "Second" })).toBeInTheDocument();
      expect(held.saves).toHaveLength(2);
    });

    describe("when a save fails while the filter hides a row", () => {
      const done = report({ id: "done" });
      const other = report({ id: "other", title: "Sign-in sheets" });

      it("keeps another row's hidden draft", async () => {
        const held = holdFetch();
        renderHub();
        await startRename();
        await userEvent.keyboard("New name{Enter}");
        await startRename("More actions for Sign-in sheets");
        await userEvent.keyboard("June");
        await userEvent.click(screen.getByRole("button", { name: "Public" }));
        await held.lists[0]!([done]);
        await held.saves[0]!(false);
        noField();

        await userEvent.click(screen.getByRole("button", { name: "All" }));
        await held.lists.at(-1)!([done, other]);
        expect(field("New name for Sign-in sheets")).toHaveValue("June");
      });

      it("has the failed name waiting in its row", async () => {
        const held = holdFetch();
        renderHub();
        await startRename();
        await userEvent.keyboard("New name{Enter}");
        await userEvent.click(screen.getByRole("button", { name: "Public" }));
        await held.lists[0]!([other]);
        await held.saves[0]!(false);
        noField();

        const all = screen.getByRole("button", { name: "All" });
        await userEvent.click(all);
        await held.lists.at(-1)!([done, other]);
        expect(field()).toHaveValue("New name");
        expect(all).toHaveFocus();
      });
    });

    it("keeps the text through a reload, even one that drops the row for a while", async () => {
      const held = holdFetch();
      renderHub();
      await startRename();
      await userEvent.keyboard("Draft");
      await userEvent.click(screen.getByRole("button", { name: "Mine" }));
      await held.lists[0]!([report({ id: "done" })]);
      expect(field()).toHaveValue("Draft");

      await userEvent.click(screen.getByRole("button", { name: "Public" }));
      await held.lists[1]!([report({ id: "other", title: "Sign-in sheets" })]);
      noField();
      const all = screen.getByRole("button", { name: "All" });
      await userEvent.click(all);
      await held.lists[2]!([report({ id: "done" })]);
      expect(field()).toHaveValue("Draft");
      // Back by itself, so it doesn't take the user's focus.
      expect(all).toHaveFocus();
    });

    it("keeps the new name through reloads until one includes it", async () => {
      const held = holdFetch();
      renderHub();
      await startRename();
      await userEvent.keyboard("New name{Enter}");
      const old = [report({ id: "done" })];

      // Mid-save.
      await userEvent.click(screen.getByRole("button", { name: "Mine" }));
      await held.lists[0]!(old);
      expect(
        screen.getByRole("link", { name: "New name" }),
      ).toBeInTheDocument();

      // Saved, and the list asked for after it is still on its way.
      await held.saves[0]!(true);
      expect(
        screen.getByRole("link", { name: "New name" }),
      ).toBeInTheDocument();

      // The list asked for after the save has the last word.
      await held.lists[1]!([
        report({ id: "done", title: "Renamed elsewhere" }),
      ]);
      expect(screen.getByText("Renamed elsewhere")).toBeInTheDocument();
    });

    it("saves two renames of one report in order, and a failed second keeps the first", async () => {
      const held = holdFetch();
      renderHub();
      await startRename();
      await userEvent.keyboard("First{Enter}");
      await startRename("More actions for First");
      await userEvent.keyboard("Second{Enter}");
      expect(held.saves).toHaveLength(1);

      await held.saves[0]!(true);
      expect(held.saves).toHaveLength(2);
      expect(screen.getByText("Second")).toBeInTheDocument();
      await held.saves[1]!(false);

      expect(field("New name for First")).toHaveValue("Second");
    });
  });

  it("shows Make public at once, and takes it back if the save fails", async () => {
    let fail: () => void = () => undefined;
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    jest.mocked(global.fetch).mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          fail = () => void jsonResponse(false).then(resolve);
        }),
    );
    render(withPrivilege(PrivilegeLevel.Admin, <Hub initial={initial} />));
    await openMenu();
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Make public" }),
    );
    const row = screen.getByRole("listitem");
    expect(within(row).getByText("Public")).toBeInTheDocument();

    await act(async () => fail());
    expect(within(row).queryByText("Public")).not.toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: '"Vacancy Report" is still private.',
      }),
    );
  });

  it("sets Delete apart only when there's something above it", async () => {
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <Hub
          initial={hubData({
            reports: [
              report({ id: "done" }),
              report({
                id: "failed",
                title: "Failed one",
                status: "FAILED",
                hasFile: false,
              }),
            ],
          })}
        />,
      ),
    );
    await openMenu();
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Download",
      "Rename",
      "Delete",
    ]);
    expect(screen.getByRole("separator")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await userEvent.click(
      screen.getByRole("button", { name: "More actions for Failed one" }),
    );
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  it("asks before deleting, and keeps the dialog open if the delete fails", async () => {
    jest.mocked(global.fetch).mockImplementation(() => jsonResponse(false));
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={initial} />));
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    // Several rows can read "Vacancy Report": the format and date say which.
    expect(
      within(screen.getByRole("alertdialog")).getByText(
        /^"Vacancy Report" \(PDF, .+\) will be removed/,
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/reports/done",
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
  });

  it("offers Make public only when acting as an Admin", async () => {
    okFetch();
    const { unmount } = render(
      withPrivilege(PrivilegeLevel.Leader, <Hub initial={initial} />),
    );
    await openMenu();
    expect(
      screen.queryByRole("menuitem", { name: "Make public" }),
    ).not.toBeInTheDocument();
    unmount();

    render(withPrivilege(PrivilegeLevel.Admin, <Hub initial={initial} />));
    await openMenu();
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Make public" }),
    );
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/reports/done",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ public: true }),
      }),
    );
  });
});

describe("ReportsHub hydration", () => {
  const RealDateTimeFormat = Intl.DateTimeFormat;
  const realToLocaleDateString = Date.prototype.toLocaleDateString;

  /** Makes dates format in `timeZone`, standing in for the runtime's zone. */
  function useDefaultTimeZone(timeZone: string) {
    jest
      .spyOn(Intl, "DateTimeFormat")
      .mockImplementation(
        (
          locales?: Intl.LocalesArgument,
          options?: Intl.DateTimeFormatOptions,
        ) => new RealDateTimeFormat(locales, { timeZone, ...options }),
      );
    jest
      .spyOn(Date.prototype, "toLocaleDateString")
      .mockImplementation(function (this: Date, locales, options) {
        return realToLocaleDateString.call(this, locales, {
          timeZone,
          ...options,
        });
      });
  }

  it("hydrates without a mismatch when the server is in UTC and the browser is not", async () => {
    // 6:19pm Pacific on Nov 20 is 02:19 UTC on Nov 21.
    const initial = hubData({
      reports: [
        report({ id: "done", requestedAt: "2026-11-21T02:19:00.000Z" }),
      ],
      counts: { total: 1, running: 0, failed: 0 },
    });
    useDefaultTimeZone("UTC");
    const container = document.createElement("div");
    container.innerHTML = renderToString(
      withPrivilege(PrivilegeLevel.Leader, <Hub initial={initial} />),
    );
    document.body.appendChild(container);

    jest.restoreAllMocks();
    jest.mocked(hasPrivilegeFor).mockReturnValue(false);
    useDefaultTimeZone("America/Los_Angeles");
    const recoverableErrors: unknown[] = [];
    const root = await act(async () =>
      hydrateRoot(
        container,
        withPrivilege(PrivilegeLevel.Leader, <Hub initial={initial} />),
        { onRecoverableError: (error) => recoverableErrors.push(error) },
      ),
    );

    expect(recoverableErrors).toEqual([]);
    // The App Time Zone's day and time, not the browser's Pacific 6:19 PM.
    expect(container.textContent).toMatch(/Nov 20, (2026|9:19 PM)/);
    act(() => root.unmount());
    container.remove();
  });
});

describe("NewReportMenu", () => {
  const onPick = jest.fn();
  async function openMenu(privilege: PrivilegeLevel) {
    onPick.mockReset();
    render(
      withPrivilege(
        privilege,
        <NewReportMenu fullPageLinks onPick={onPick}>
          New report
        </NewReportMenu>,
      ),
    );
    await userEvent.click(screen.getByRole("button", { name: /New report/ }));
  }

  it("lists the Leader reports but not the Admin-only ones to a Leader", async () => {
    await openMenu(PrivilegeLevel.Leader);

    // Leaders read this, so it doesn't talk about Admins.
    expect(
      screen.getByRole("menuitem", { name: /Committee Roster/ }),
    ).not.toHaveTextContent(/admin|leader/i);
    expect(
      screen.getByRole("menuitem", { name: /Changes Report/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: /Petition Outcomes/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: /Designated Petition/ }),
    ).not.toBeInTheDocument();
  });

  it("hands the picked type and the button to the caller", async () => {
    await openMenu(PrivilegeLevel.Leader);
    await userEvent.click(
      screen.getByRole("menuitem", { name: /Sign-In Sheet/ }),
    );
    expect(onPick).toHaveBeenCalledWith(
      "signInSheet",
      screen.getByRole("button", { name: /New report/ }),
    );
  });

  it("says there's more below only while there is", async () => {
    const size = (name: "scrollHeight" | "clientHeight", value: number) =>
      jest.spyOn(HTMLElement.prototype, name, "get").mockReturnValue(value);
    size("scrollHeight", 500);
    size("clientHeight", 200);
    await openMenu(PrivilegeLevel.Admin);
    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("More")).toBeInTheDocument();

    menu.scrollTop = 300;
    fireEvent.scroll(menu);
    expect(within(menu).queryByText("More")).not.toBeInTheDocument();
  });

  it("adds Petition Outcomes and the full-page reports for an Admin", async () => {
    await openMenu(PrivilegeLevel.Admin);

    expect(
      screen.getByRole("menuitem", { name: /Petition Outcomes/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: /Designated Petition/ }),
    ).toHaveAttribute("href", "/petitions");
    expect(
      screen.getByRole("menuitem", { name: /Committee Report \(Advanced\)/ }),
    ).toBeInTheDocument();
  });
});

describe("ReportsHub Try again", () => {
  const failed = report({
    id: "f1",
    status: "FAILED",
    fileType: null,
    hasFile: false,
    options: {
      type: "vacancyReport",
      name: "Vacancy Report - November 18, 2026",
      format: "xlsx",
      scope: "countywide",
      vacancyFilter: "all",
    },
  });
  const failedList = hubData({
    pinned: [failed],
    jobsSignature: "|1",
    counts: { total: 0, running: 0, failed: 1 },
  });
  const runningList = hubData({
    pinned: [
      {
        ...failed,
        status: "PROCESSING",
        options: null,
        requestedAt: "2026-12-01T15:00:00.000Z",
      },
    ],
    jobsSignature: "f1|0",
    runningIds: ["f1"],
    counts: { total: 1, running: 1, failed: 0 },
  });

  /** Answers the rerun with `rerun()` and the list with `list`. */
  function serve(rerun: () => Promise<Response>, list: ReportsHubData) {
    const fetchMock = jest.fn((url: string) => {
      if (url === "/api/reports/f1/rerun") return rerun();
      if (url.startsWith("/api/reports?")) {
        return Promise.resolve(jsonReply(200, list));
      }
      return new Promise<Response>(() => undefined);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    return {
      reruns: () =>
        fetchMock.mock.calls.filter(([url]) => url.endsWith("/rerun")).length,
      lists: () =>
        fetchMock.mock.calls
          .map(([url]) => url)
          .filter((url) => url.startsWith("/api/reports?")),
    };
  }
  const jsonReply = (status: number, body: unknown) =>
    ({
      ok: status < 400,
      status,
      statusText: "",
      headers: new Headers({ "content-type": "application/json" }),
      json: () => Promise.resolve(body),
    }) as Response;
  const accepted = () =>
    Promise.resolve(jsonReply(200, { reportId: "f1", jobsAhead: 0 }));

  it("reruns in one click, on the same row, and moves focus to New report", async () => {
    const calls = serve(accepted, runningList);
    render(withPrivilege(PrivilegeLevel.Admin, <Hub initial={failedList} />));

    await userEvent.click(screen.getByRole("button", { name: /^Try again/ }));

    expect(await screen.findByText("Generating…")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(calls.reruns()).toBe(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New report" })).toHaveFocus();
    expect(mockCapture).toHaveBeenCalledWith("report_requested", {
      report_type: "VacancyReport",
      report_key: "vacancyReport",
      format: "xlsx",
    });
  });

  it("sends one request for two quick clicks", async () => {
    const calls = serve(() => new Promise(() => undefined), runningList);
    render(withPrivilege(PrivilegeLevel.Admin, <Hub initial={failedList} />));

    const button = screen.getByRole("button", { name: /^Try again/ });
    await userEvent.dblClick(button);

    expect(calls.reruns()).toBe(1);
    expect(button).toHaveAttribute("aria-disabled", "true");
  });

  it("goes to All from the Failed list, where a running report isn't shown", async () => {
    window.history.replaceState(null, "", "/reports?filter=failed");
    const calls = serve(accepted, runningList);
    const { pinned, ...rest } = failedList;
    render(
      withPrivilege(
        PrivilegeLevel.Admin,
        <Hub
          initial={{ ...rest, filter: "failed", pinned: [], reports: pinned }}
        />,
      ),
    );
    await userEvent.click(screen.getByRole("button", { name: /^Try again/ }));

    expect(await screen.findByText("Generating…")).toBeInTheDocument();
    expect(calls.lists().at(-1)).toContain("filter=all");
  });

  it("stays on a filter the user picked while the rerun was starting", async () => {
    let answer = (_: Response) => undefined as void;
    const calls = serve(
      () => new Promise<Response>((resolve) => (answer = resolve)),
      hubData({ filter: "public" }),
    );
    render(withPrivilege(PrivilegeLevel.Admin, <Hub initial={failedList} />));

    await userEvent.click(screen.getByRole("button", { name: /^Try again/ }));
    await userEvent.click(screen.getByRole("button", { name: "Public" }));
    await act(async () =>
      answer(jsonReply(200, { reportId: "f1", jobsAhead: 0 })),
    );

    await waitFor(() => expect(calls.lists()).toHaveLength(2));
    expect(calls.lists().every((url) => url.includes("filter=public"))).toBe(
      true,
    );
    expect(window.location.search).toBe("?filter=public");
  });

  describe("when the user follows a link while the rerun is starting", () => {
    const onFailed = hubData({
      filter: "failed",
      reports: failedList.pinned,
      counts: failedList.counts,
    });
    const clickTryAgain = async () => {
      let answer = (_: Response) => undefined as void;
      serve(
        () => new Promise<Response>((resolve) => (answer = resolve)),
        hubData({}),
      );
      window.history.replaceState({ router: 1 }, "", "/reports?filter=failed");
      const view = render(
        withPrivilege(PrivilegeLevel.Admin, <Hub initial={onFailed} />),
      );
      await userEvent.click(screen.getByRole("button", { name: /^Try again/ }));
      return {
        view,
        accept: () =>
          act(async () =>
            answer(jsonReply(200, { reportId: "f1", jobsAhead: 0 })),
          ),
      };
    };

    it("leaves the next page's URL alone", async () => {
      const { view, accept } = await clickTryAgain();
      view.unmount();
      window.history.replaceState(null, "", "/committees?city=ROCHESTER");

      await accept();

      expect(window.location.pathname + window.location.search).toBe(
        "/committees?city=ROCHESTER",
      );
    });

    it("leaves it alone when the rerun fails and the list has shrunk", async () => {
      jest.spyOn(console, "error").mockImplementation(() => undefined);
      let answer = (_: Response) => undefined as void;
      serve(
        () => new Promise<Response>((resolve) => (answer = resolve)),
        hubData({ filter: "failed", page: 1 }),
      );
      window.history.replaceState(null, "", "/reports?filter=failed&page=2");
      const view = render(
        withPrivilege(
          PrivilegeLevel.Admin,
          <Hub initial={{ ...onFailed, page: 2, totalPages: 2 }} />,
        ),
      );
      await userEvent.click(screen.getByRole("button", { name: /^Try again/ }));
      view.unmount();
      window.history.replaceState(null, "", "/committees?city=ROCHESTER");

      await act(async () => {
        answer(jsonReply(409, { error: "Already running" }));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      expect(window.location.pathname + window.location.search).toBe(
        "/committees?city=ROCHESTER",
      );
    });

    it("keeps the router's state, so the link isn't cancelled", async () => {
      const { accept } = await clickTryAgain();

      await accept();

      expect(window.location.search).toBe("");
      expect(window.history.state).toEqual({ router: 1 });
    });
  });

  it("shows the list the URL names on Back, though the router saw no change", async () => {
    window.history.replaceState(null, "", "/reports?filter=failed");
    const onFailed = hubData({
      filter: "failed",
      reports: failedList.pinned,
      counts: failedList.counts,
    });
    const calls = serve(accepted, onFailed);
    render(withPrivilege(PrivilegeLevel.Admin, <Hub initial={onFailed} />));
    await userEvent.click(screen.getByRole("button", { name: /^Try again/ }));
    await waitFor(() => expect(window.location.search).toBe(""));
    const before = calls.lists().length;

    window.history.replaceState(null, "", "/reports?filter=failed");
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));

    await waitFor(() =>
      expect(calls.lists().slice(before)).toEqual([
        expect.stringContaining("filter=failed"),
      ]),
    );
    expect(screen.getByRole("button", { name: /^Failed ?1/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("offers Try again again when the list can't be reloaded", async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    global.fetch = jest.fn((url: string) =>
      url.endsWith("/rerun")
        ? accepted()
        : Promise.reject(new TypeError("offline")),
    ) as unknown as typeof fetch;
    render(withPrivilege(PrivilegeLevel.Admin, <Hub initial={failedList} />));

    const button = screen.getByRole("button", { name: /^Try again/ });
    await userEvent.click(button);

    await waitFor(() =>
      expect(button).toHaveAttribute("aria-disabled", "false"),
    );
  });

  it("says why a rerun was refused, and offers it again", async () => {
    serve(
      () =>
        Promise.resolve(
          jsonReply(403, {
            error: "You do not have access to the requested jurisdiction",
          }),
        ),
      failedList,
    );
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    render(withPrivilege(PrivilegeLevel.Leader, <Hub initial={failedList} />));

    const button = screen.getByRole("button", { name: /^Try again/ });
    await userEvent.click(button);

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        title: "Couldn't run the report again",
        description: "You do not have access to the requested jurisdiction",
        variant: "destructive",
      }),
    );
    expect(button).toHaveAttribute("aria-disabled", "false");
    expect(button).toHaveFocus();
    expect(mockCapture).not.toHaveBeenCalled();
  });
});
