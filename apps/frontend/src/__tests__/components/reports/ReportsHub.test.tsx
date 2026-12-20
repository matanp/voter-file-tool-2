import React, { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import { ReportsHub } from "~/components/reports/ReportsHub";
import { NewReportMenu } from "~/components/reports/NewReportMenu";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { hasPrivilegeFor } from "~/lib/utils";
import type { HubReport, ReportsHubData } from "~/lib/reportsHub";

// The real GlobalContext module pulls in next-auth's useSession, which is not
// transformed under jest; mock it down to a bare context like other UI tests do.
jest.mock("~/components/providers/GlobalContext", () => ({
  GlobalContext: React.createContext({
    actingPrivilege: "ReadAccess",
    setActingPrivilege: () => undefined,
  }),
}));

// Next's hook updates on replaceState, links and Back; here, a render reads the URL.
jest.mock("next/navigation", () => ({
  useSearchParams: () => {
    const { search } = window.location;
    return React.useMemo(() => new URLSearchParams(search), [search]);
  },
}));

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
    fileSize: 353_000,
    hasFile: true,
    public: false,
    mine: true,
    author: null,
    requestedAt: "2026-11-18T15:00:00.000Z",
    importStats: null,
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
    counts: { total: 0, running: 0, failed: 0 },
    ...overrides,
  };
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
  mockCapture.mockReset();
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
        fileSize: null,
        hasFile: false,
      }),
      report({
        id: "failed",
        title: null,
        reportType: "ChangesReport",
        status: "FAILED",
        fileType: null,
        fileSize: null,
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
    counts: { total: 4, running: 1, failed: 1 },
  });

  it("shows the counts, the pinned jobs and the finished reports in one list", () => {
    render(withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />));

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

  it("drops the date suffix and a type that repeats the title", () => {
    render(withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />));

    const row = screen
      .getByTitle("Vacancy Report - November 18, 2026")
      .closest("li")!;
    expect(within(row).getByText("Vacancy Report")).toBeInTheDocument();
    expect(within(row).getAllByText("Vacancy Report")).toHaveLength(1);
    expect(within(row).getByText("345 KB")).toBeInTheDocument();
  });

  it("offers no download until the file's type is known, nor without a stored file", () => {
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <ReportsHub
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
      screen.queryByRole("link", { name: /^Download/ }),
    ).not.toBeInTheDocument();
  });

  it("opens a PDF inline in a new tab through the file route", async () => {
    const open = jest.spyOn(window, "open").mockImplementation(() => null);
    render(withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />));

    await userEvent.click(
      screen.getByRole("button", {
        name: "More actions for Vacancy Report - November 18, 2026",
      }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Open in new tab" }),
    );

    expect(open).toHaveBeenCalledWith(
      "/api/reports/done/file?disposition=inline",
      "_blank",
      "noopener",
    );
    expect(mockCapture).toHaveBeenCalledWith(
      "report_downloaded",
      expect.objectContaining({ via: "view" }),
    );
  });

  it("offers Try again on a failed job, opening that report's form in the drawer", async () => {
    render(withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />));

    const tryAgain = screen.getByRole("button", { name: /Try again/ });
    await userEvent.click(tryAgain);

    expect(
      screen.getByRole("dialog", { name: "Changes Report" }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(tryAgain).toHaveFocus();
  });

  it("marks other people's public reports and gives them no rename or delete", async () => {
    render(withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />));

    const row = screen.getByText("Countywide roster").closest("li")!;
    expect(within(row).getByText("Public")).toBeInTheDocument();
    expect(within(row).getAllByText("by Pat Admin").length).toBeGreaterThan(0);
    // An XLSX has nothing to open in a tab, and it isn't the user's: no menu.
    expect(
      within(row).queryByRole("button", { name: /More actions/ }),
    ).not.toBeInTheDocument();
  });

  it("downloads through the file route and records it with the report's type and format", async () => {
    render(withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />));
    const link = screen.getByRole("link", {
      name: "Download Countywide roster",
    });
    expect(link).toHaveAttribute("href", "/api/reports/shared/file");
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
    render(withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />));

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });

    expect(global.fetch).toHaveBeenCalledWith("/api/reports?filter=all&page=1");
  });

  it("points to the failed jobs that All doesn't pin", async () => {
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <ReportsHub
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
        <ReportsHub initial={hubData({ ...page, filter: "failed" })} />,
      ),
    );
    expect(screen.getByText("1–1 of 60 failed")).toBeInTheDocument();

    window.history.replaceState(null, "", "/reports");
    rerender(
      withPrivilege(
        PrivilegeLevel.Leader,
        <ReportsHub key="all" initial={hubData({ ...page, filter: "all" })} />,
      ),
    );
    expect(screen.getByText("1–1 of 60 finished")).toBeInTheDocument();
  });

  it("asks the API for the chosen filter", async () => {
    render(withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />));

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
      withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />),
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
        <ReportsHub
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
    render(withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />));

    expect(screen.getByRole("button", { name: "Mine" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/reports?filter=mine&page=2",
    );
  });

  it("follows the URL on Back between two views of the mounted page", () => {
    const hub = withPrivilege(
      PrivilegeLevel.Leader,
      <ReportsHub initial={data} />,
    );
    const { rerender } = render(hub);

    // The router keeps the page, and the same `initial`; only the URL changes.
    window.history.replaceState(null, "", "/reports?filter=mine");
    rerender(
      withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />),
    );

    expect(screen.getByRole("button", { name: "Mine" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/reports?filter=mine&page=1",
    );
  });

  it("keeps the last page the server sent for a page past the end", () => {
    window.history.replaceState(null, "", "/reports?page=99");
    render(
      withPrivilege(
        PrivilegeLevel.Leader,
        <ReportsHub initial={{ ...data, page: 3, totalPages: 3 }} />,
      ),
    );

    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("doesn't load again when the URL matches the server's data", () => {
    render(withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={data} />));

    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("says when there are no reports yet", () => {
    render(
      withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={hubData()} />),
    );

    expect(screen.getByText("No reports yet")).toBeInTheDocument();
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

  it("renames a report and closes the dialog", async () => {
    okFetch();
    render(
      withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={initial} />),
    );
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const input = screen.getByLabelText("Name");
    await userEvent.clear(input);
    await userEvent.type(input, "LD 17 vacancies{Enter}");

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/reports/done",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ title: "LD 17 vacancies" }),
        // useApiMutation's timeout, so a hung request can't lock the dialog.
        signal: expect.any(AbortSignal) as unknown,
      }),
    );
    expect(await screen.findByText("Vacancy Report")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith("/api/reports?filter=all&page=1");
  });

  it("returns focus to the row's menu button when the rename is cancelled", async () => {
    render(
      withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={initial} />),
    );
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "More actions for Vacancy Report - November 18, 2026",
      }),
    ).toHaveFocus();
  });

  it("asks before deleting, and keeps the dialog open if the delete fails", async () => {
    jest.mocked(global.fetch).mockImplementation(() => jsonResponse(false));
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={initial} />),
    );
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    // Several rows can read "Vacancy Report": the format and date say which.
    expect(
      within(screen.getByRole("alertdialog")).getByText(
        /^"Vacancy Report" \(PDF, Nov 18(, 2026)?\) will be removed/,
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
      withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={initial} />),
    );
    await openMenu();
    expect(
      screen.queryByRole("menuitem", { name: "Make public" }),
    ).not.toBeInTheDocument();
    unmount();

    render(
      withPrivilege(PrivilegeLevel.Admin, <ReportsHub initial={initial} />),
    );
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
      withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={initial} />),
    );
    document.body.appendChild(container);

    jest.restoreAllMocks();
    jest.mocked(hasPrivilegeFor).mockReturnValue(false);
    useDefaultTimeZone("America/Los_Angeles");
    const recoverableErrors: unknown[] = [];
    await act(async () => {
      hydrateRoot(
        container,
        withPrivilege(PrivilegeLevel.Leader, <ReportsHub initial={initial} />),
        { onRecoverableError: (error) => recoverableErrors.push(error) },
      );
    });

    expect(recoverableErrors).toEqual([]);
    expect(container.textContent).toContain("Nov 20");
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
