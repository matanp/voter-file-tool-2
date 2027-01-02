/**
 * The top bar's report status: what the button and the list show, what's said
 * aloud, when "ready" clears, Try again, and the analytics for how jobs end.
 */
import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReportsHub } from "~/components/reports/ReportsHub";
import { ReportStatusMenu } from "~/components/reports/ReportStatusMenu";
import { resetOpenedReports } from "~/components/reports/openedReports";
import {
  addUnstartedReport,
  keepUnstartedReports,
  type StartFailure,
} from "~/components/reports/unstartedReports";
import {
  API_MUTATION_EVENT,
  type ApiMutationDetail,
} from "~/hooks/useApiMutation";
import { trackReportRequested } from "~/lib/analytics";
import type { RecentReport, ReportJobsStatus } from "~/lib/recentReports";
import type { HubReport, ReportsHubData } from "~/lib/reportsHub";
import {
  fetchJsonResponse,
  installFetchMock,
  type FetchJsonResponse,
} from "../../utils/mocks";

let mockPathname = "/committees";
jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("~/components/providers/GlobalContext", () => ({
  GlobalContext: React.createContext({
    actingPrivilege: "ReadAccess",
    setActingPrivilege: () => undefined,
  }),
}));
const mockCapture = jest.fn<void, unknown[]>();
jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: (...args: unknown[]) => mockCapture(...args) },
}));

const at = (minute: number) =>
  new Date(Date.UTC(2026, 11, 25, 15, minute)).toISOString();

function running(overrides: Partial<RecentReport> = {}): RecentReport {
  return {
    id: "sheet",
    title: "Sign-In Sheet - December 25, 2026",
    reportType: "SignInSheet",
    status: "PROCESSING",
    fileType: null,
    hasFile: false,
    requestedAt: at(0),
    finishedAt: null,
    lost: false,
    refusal: null,
    rerun: null,
    ...overrides,
  };
}
const ready = (overrides: Partial<RecentReport> = {}) =>
  running({
    status: "COMPLETED",
    fileType: "PDF",
    hasFile: true,
    finishedAt: at(1),
    ...overrides,
  });
const failed = (overrides: Partial<RecentReport> = {}) =>
  running({
    status: "FAILED",
    finishedAt: at(1),
    rerun: { type: "signInSheet", format: "pdf" },
    ...overrides,
  });

/** What GET /api/reports/status answers now. */
let recent: RecentReport[] = [];
let rerunAnswer: () => FetchJsonResponse | Promise<FetchJsonResponse>;
let fetchMock: ReturnType<typeof installFetchMock>;
const status = (): ReportJobsStatus => ({
  signature: recent.map((r) => r.id + r.status).join(),
  running: 0,
  failed: 0,
  recent,
});
const checks = () =>
  fetchMock.mock.calls.filter(([url]) => url === "/api/reports/status").length;

const button = () => screen.queryByRole("button", { name: /^Recent reports/ });
const spoken = () =>
  screen.getByText((_, el) => el?.getAttribute("aria-live") === "polite");
const flush = () => act(async () => undefined);

async function renderMenu() {
  const view = render(<ReportStatusMenu userId="u1" />);
  await flush();
  return view;
}
/** The server moves on, and the tab comes back into view, which checks. */
async function moveTo(next: RecentReport[]) {
  recent = next;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}
function mutated(url: string) {
  return act(async () => {
    window.dispatchEvent(
      new CustomEvent<ApiMutationDetail>(API_MUTATION_EVENT, {
        detail: { url },
      }),
    );
  });
}
const ignoreNavigation = () =>
  window.addEventListener("click", (event) => event.preventDefault(), {
    once: true,
  });

beforeEach(() => {
  mockPathname = "/committees";
  localStorage.clear();
  resetOpenedReports();
  keepUnstartedReports(() => false);
  mockCapture.mockReset();
  recent = [];
  rerunAnswer = () => fetchJsonResponse({ reportId: "sheet", jobsAhead: 0 });
  fetchMock = installFetchMock(async (input) =>
    String(input).endsWith("/rerun")
      ? rerunAnswer()
      : fetchJsonResponse(status()),
  );
});
afterEach(() => jest.useRealTimers());

describe("the button", () => {
  it("isn't there for someone with no reports", async () => {
    await renderMenu();
    expect(button()).not.toBeInTheDocument();
  });

  it("goes from generating to ready to failed", async () => {
    recent = [running()];
    await renderMenu();
    expect(button()).toHaveAccessibleName("Recent reports: 1 generating");

    await moveTo([ready()]);
    expect(button()).toHaveAccessibleName("Recent reports: 1 ready");

    await moveTo([ready(), failed({ id: "other", finishedAt: at(2) })]);
    expect(button()).toHaveAccessibleName("Recent reports: 1 failed, 1 ready");
  });

  it("doesn't count reports that finished before this browser's first visit", async () => {
    recent = [ready(), failed({ id: "old" })];
    await renderMenu();
    expect(button()).toHaveAccessibleName("Recent reports");
  });

  it("counts one that finished while the app was closed", async () => {
    recent = [running()];
    const { unmount } = await renderMenu();
    unmount();
    recent = [ready()];
    await renderMenu();
    expect(button()).toHaveAccessibleName("Recent reports: 1 ready");
  });

  it("works when the browser blocks storage", async () => {
    const blocked = jest
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    recent = [running()];
    await renderMenu();
    await moveTo([ready()]);
    expect(button()).toHaveAccessibleName("Recent reports: 1 ready");
    blocked.mockRestore();
  });
});

describe("what a screen reader hears", () => {
  it("says when a report starts, is ready and fails, but not what was there at the start", async () => {
    recent = [ready({ id: "old", finishedAt: at(0) })];
    await renderMenu();
    expect(spoken()).toHaveTextContent(/^$/);

    await moveTo([running(), ...recent]);
    expect(spoken()).toHaveTextContent("Generating Sign-In Sheet.");
    await moveTo([ready(), recent[1]!]);
    expect(spoken()).toHaveTextContent("Sign-In Sheet is ready.");
    await moveTo([
      failed({ id: "b", title: "My roster", finishedAt: at(3) }),
      ...recent,
    ]);
    expect(spoken()).toHaveTextContent("My roster failed.");
  });

  it("says it again for a second report with the same name", async () => {
    recent = [running(), running({ id: "second" })];
    await renderMenu();
    await moveTo([running({ id: "second" }), ready()]);
    const first = spoken().firstChild;
    await moveTo([ready({ id: "second", finishedAt: at(2) }), ready()]);
    expect(spoken()).toHaveTextContent("Sign-In Sheet is ready.");
    // A live region speaks when its content changes.
    expect(spoken().firstChild).not.toBe(first);
  });

  it("doesn't announce an older report that moves up when another is deleted", async () => {
    recent = [ready({ finishedAt: at(5) })];
    await renderMenu();
    await moveTo([ready({ id: "older", title: "Older", finishedAt: at(1) })]);
    expect(spoken()).toHaveTextContent(/^$/);
  });
});

describe("when ready clears", () => {
  beforeEach(async () => {
    recent = [running()];
  });

  it("clears when the report is opened, and stays cleared after a reload", async () => {
    const { unmount } = await renderMenu();
    await moveTo([ready()]);
    await userEvent.click(button()!);
    // Only looking at the list doesn't clear it.
    await userEvent.keyboard("{Escape}");
    expect(button()).toHaveAccessibleName("Recent reports: 1 ready");

    await userEvent.click(button()!);
    const link = screen.getByRole("link", { name: "Open Sign-In Sheet" });
    expect(link).toHaveAttribute(
      "href",
      "/api/reports/sheet/file?disposition=inline",
    );
    ignoreNavigation();
    await userEvent.click(link);
    expect(button()).toHaveAccessibleName("Recent reports");
    expect(mockCapture).toHaveBeenCalledWith("report_downloaded", {
      report_id: "sheet",
      report_type: "SignInSheet",
      format: "pdf",
      via: "view",
      ms_since_request: expect.any(Number) as unknown,
    });

    unmount();
    resetOpenedReports();
    await renderMenu();
    expect(button()).toHaveAccessibleName("Recent reports");
  });

  it("clears on a middle click, which opens the file too", async () => {
    await renderMenu();
    await moveTo([ready({ fileType: "XLSX" })]);
    await userEvent.click(button()!);
    fireEvent(
      screen.getByRole("link", { name: "Download Sign-In Sheet" }),
      new MouseEvent("auxclick", { bubbles: true, button: 1 }),
    );
    expect(button()).toHaveAccessibleName("Recent reports");
  });

  it("clears for good on a visit to the Reports page", async () => {
    const { rerender } = await renderMenu();
    await moveTo([ready()]);
    for (const path of ["/reports", "/committees"]) {
      mockPathname = path;
      rerender(<ReportStatusMenu userId="u1" />);
      expect(button()).toHaveAccessibleName("Recent reports");
    }
  });

  it("keeps what another window has seen that this one's list doesn't hold", async () => {
    recent = [running({ id: "a" })];
    await renderMenu();
    await moveTo([ready({ id: "a", finishedAt: at(1) })]);
    const key = "report-status-seen:u1";
    localStorage.setItem(
      key,
      JSON.stringify({ before: "", keys: [`b ${at(5)}`] }),
    );
    await userEvent.click(button()!);
    ignoreNavigation();
    await userEvent.click(screen.getByRole("link", { name: /^Open/ }));
    await moveTo([ready({ id: "b", finishedAt: at(5) }), ...recent]);
    expect(button()).toHaveAccessibleName("Recent reports");
  });

  it("clears a failed one once its row has been seen", async () => {
    await renderMenu();
    await moveTo([failed({ refusal: "Too many pages." })]);
    await userEvent.click(button()!);
    expect(screen.getByText("Too many pages.")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(button()).toHaveAccessibleName("Recent reports");
  });

  it("clears the Reports page's own Ready mark when opened from the list", async () => {
    mockPathname = "/reports";
    const row: HubReport = {
      ...running(),
      public: false,
      mine: true,
      author: null,
      importStats: null,
      options: null,
    };
    const data = (overrides: Partial<ReportsHubData>): ReportsHubData => ({
      filter: "all",
      pinned: [],
      reports: [],
      page: 1,
      pageSize: 25,
      totalPages: 1,
      reportCount: 0,
      jobsSignature: "",
      runningIds: [],
      counts: { total: 1, running: 0, failed: 0 },
      ...overrides,
    });
    fetchMock = installFetchMock(async (input) =>
      fetchJsonResponse(
        input === "/api/reports/status"
          ? status()
          : data({ reports: [{ ...row, ...ready() }] }),
      ),
    );
    const initial = data({
      pinned: [row],
      runningIds: ["sheet"],
      counts: { total: 1, running: 1, failed: 0 },
    });
    render(
      <>
        <ReportStatusMenu userId="u1" />
        <ReportsHub initial={initial} requested={initial} />
      </>,
    );
    await moveTo([ready()]);
    expect(await screen.findByText("Ready")).toBeInTheDocument();

    await userEvent.click(button()!);
    ignoreNavigation();
    await userEvent.click(
      screen.getByRole("link", { name: "Open Sign-In Sheet" }),
    );
    expect(screen.queryByText("Ready")).not.toBeInTheDocument();
  });
});

describe("Try again", () => {
  async function openFailed(report = failed()) {
    recent = [report];
    await renderMenu();
    await userEvent.click(button()!);
  }
  const tryAgain = () =>
    screen.getByRole("button", { name: "Try again: Sign-In Sheet" });

  it("reruns the report once for two clicks, and keeps focus in the list", async () => {
    await openFailed();
    let answer: (response: FetchJsonResponse) => void = () => undefined;
    rerunAnswer = () => new Promise((resolve) => (answer = resolve));
    await userEvent.click(tryAgain());
    await userEvent.click(tryAgain());
    recent = [running({ requestedAt: at(4) })];
    await act(async () => answer(fetchJsonResponse({ reportId: "sheet" })));

    const reruns = fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith("/rerun"),
    );
    expect(reruns.map(([url]) => url)).toEqual(["/api/reports/sheet/rerun"]);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Try again/ })).toBeNull(),
    );
    expect(screen.getByRole("dialog")).toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  it("says in the row why a rerun was refused, and offers it again", async () => {
    await openFailed();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    rerunAnswer = () => fetchJsonResponse({ error: "Not your committee" }, 403);
    await userEvent.click(tryAgain());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Not your committee",
    );
    expect(tryAgain()).toHaveAttribute("aria-disabled", "false");
  });

  it("keeps the reason and the focus when the refused rerun gets a new failure time", async () => {
    await openFailed();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    rerunAnswer = () => {
      recent = [failed({ requestedAt: at(4), finishedAt: at(5) })];
      return fetchJsonResponse({ error: "Internal server error" }, 500);
    };
    await userEvent.click(tryAgain());
    await flush();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Try again in a moment.",
    );
    expect(tryAgain()).toHaveFocus();
    expect(tryAgain()).toHaveAttribute("aria-disabled", "false");
  });

  const noAnswer = (next: RecentReport) => () => {
    recent = [next];
    return Promise.reject(new TypeError("Failed to fetch"));
  };

  it("moves the focus to the heading when a rerun without an answer did start", async () => {
    await openFailed();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    rerunAnswer = noAnswer(running({ requestedAt: at(4) }));
    tryAgain().focus();
    await userEvent.keyboard("{Enter}");
    await flush();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Recent reports" }),
    ).toHaveFocus();
  });

  it("shows the new run's own reason when a rerun without an answer did run and failed", async () => {
    await openFailed();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    rerunAnswer = noAnswer(
      failed({
        requestedAt: at(4),
        finishedAt: at(5),
        refusal: "Too many pages.",
      }),
    );
    await userEvent.click(tryAgain());
    await flush();

    expect(screen.getByText("Too many pages.")).toBeInTheDocument();
    expect(screen.queryByText(/No answer/)).not.toBeInTheDocument();
  });

  it("says a rerun got no answer while nothing new is known", async () => {
    await openFailed();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    rerunAnswer = noAnswer(failed());
    await userEvent.click(tryAgain());
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /^No answer from the server\. The report may still have started/,
    );
  });

  it("forgets why a rerun was refused once the report runs", async () => {
    await openFailed();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    rerunAnswer = () => fetchJsonResponse({ error: "Not yours" }, 403);
    await userEvent.click(tryAgain());
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent("Not yours");
    await moveTo([running({ requestedAt: at(4) })]);
    await moveTo([failed({ requestedAt: at(4), finishedAt: at(5) })]);
    expect(screen.queryByText(/Not yours/)).not.toBeInTheDocument();
  });

  it.each([
    ["a drawer report", "SignInSheet", "/reports?new=signInSheet"],
    ["a petition", "DesignatedPetition", "/petitions"],
  ] as const)(
    "offers the form instead for %s with nothing saved",
    async (_, reportType, href) => {
      await openFailed(failed({ reportType, rerun: null }));
      expect(
        screen.getByRole("link", { name: "Open form: Sign-In Sheet" }),
      ).toHaveAttribute("href", href);
    },
  );
});

describe("a request that failed after its form was closed", () => {
  const unstarted = (
    type: "SignInSheet" | "VacancyReport",
    failure: StartFailure = "error",
  ) => addUnstartedReport({ type, href: "/x", message: "Sorry.", failure });

  it("is in the list with the reason, until the list has been seen", async () => {
    await renderMenu();
    act(() =>
      addUnstartedReport({
        type: "SignInSheet",
        href: "/reports?new=signInSheet",
        message: "No connection.",
        failure: "error",
      }),
    );
    expect(spoken()).toHaveTextContent("Sign-In Sheet didn't start.");
    expect(button()).toHaveAccessibleName("Recent reports: 1 failed");
    await userEvent.click(button()!);
    expect(
      within(screen.getByRole("dialog")).getByText("No connection."),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(button()).not.toBeInTheDocument();
  });

  it("keeps a refusal when another report of its type fails", async () => {
    recent = [running({ id: "other" })];
    await renderMenu();
    act(() => unstarted("SignInSheet", "refused"));
    await moveTo([failed({ id: "other" })]);
    expect(button()).toHaveAccessibleName("Recent reports: 2 failed");
  });

  it("gives way to the report's own failed row", async () => {
    await renderMenu();
    act(() => unstarted("SignInSheet"));
    await moveTo([failed()]);
    expect(button()).toHaveAccessibleName("Recent reports: 1 failed");
  });
});

describe("two requests that failed after their forms were closed", () => {
  it("says the first one's news only once", async () => {
    await renderMenu();
    for (const type of ["VacancyReport", "SignInSheet"] as const) {
      act(() =>
        addUnstartedReport({
          type,
          href: "/x",
          message: "Sorry.",
          failure: "error",
        }),
      );
    }
    await moveTo([failed()]);
    expect(spoken()).toHaveTextContent(/^Sign-In Sheet failed\.$/);
  });
});

describe("a request that got no answer after its form was closed", () => {
  const noAnswer = () =>
    act(() =>
      addUnstartedReport({
        type: "SignInSheet",
        href: "/reports?new=signInSheet",
        message: "Sorry.",
        failure: "noAnswer",
      }),
    );

  it("asks the user to check, and isn't counted as failed", async () => {
    await renderMenu();
    noAnswer();
    expect(spoken()).toHaveTextContent(
      "No answer from the server about Sign-In Sheet.",
    );
    expect(button()).toHaveAccessibleName("Recent reports: 1 to check");
    await userEvent.click(button()!);
    expect(
      screen.getByText(
        "No answer from the server. Check here before you try again.",
      ),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(button()).not.toBeInTheDocument();
  });

  it.each([
    ["starts", [running({ id: "other" })], "1 generating, 1 to check"],
    ["is ready", [ready({ id: "other" })], "1 to check, 1 ready"],
    ["fails", [failed({ id: "other" })], "1 failed, 1 to check"],
  ])("stays when a report of its type %s", async (_, next, label) => {
    await renderMenu();
    noAnswer();
    await moveTo(next);
    expect(button()).toHaveAccessibleName(`Recent reports: ${label}`);
  });
});

describe("analytics", () => {
  const ends = () =>
    mockCapture.mock.calls.filter(
      ([event]) => event === "report_completed" || event === "report_failed",
    );

  it("records how a report ended, and then how its rerun ended, once each", async () => {
    await renderMenu();
    trackReportRequested("sheet", { type: "signInSheet", format: "pdf" }, 0);
    await moveTo([running()]);
    await moveTo([failed()]);
    await moveTo([failed()]);
    const props = {
      report_id: "sheet",
      report_type: "SignInSheet",
      report_key: "signInSheet",
      format: "pdf",
      ms_since_request: 60_000,
      ms_click_to_ready: expect.any(Number) as unknown,
      tab_was_hidden: false,
    };
    expect(ends()).toEqual([["report_failed", props]]);

    await userEvent.click(button()!);
    recent = [running({ requestedAt: at(4) })];
    await userEvent.click(screen.getByRole("button", { name: /^Try again/ }));
    await waitFor(() =>
      expect(button()).toHaveAccessibleName("Recent reports: 1 generating"),
    );
    await moveTo([ready({ requestedAt: at(4), finishedAt: at(6) })]);
    expect(ends()).toEqual([
      ["report_failed", props],
      ["report_completed", { ...props, ms_since_request: 120_000 }],
    ]);
  });

  it("counts a rerun's time to ready from its click", async () => {
    recent = [failed()];
    await renderMenu();
    await userEvent.click(button()!);
    recent = [running({ requestedAt: at(4) })];
    let now = 7000;
    const clock = jest.spyOn(performance, "now").mockImplementation(() => now);
    rerunAnswer = () => {
      now += 1000;
      return fetchJsonResponse({ reportId: "sheet", jobsAhead: 0 });
    };
    await userEvent.click(screen.getByRole("button", { name: /^Try again/ }));
    await waitFor(() =>
      expect(button()).toHaveAccessibleName("Recent reports: 1 generating"),
    );
    now += 2500;
    await moveTo([ready({ requestedAt: at(4), finishedAt: at(6) })]);
    clock.mockRestore();

    expect(ends()).toEqual([
      [
        "report_completed",
        expect.objectContaining({ ms_click_to_ready: 3500 }),
      ],
    ]);
  });

  it("doesn't take an answer from before a rerun for the rerun's end", async () => {
    recent = [failed()];
    await renderMenu();
    let old: (response: FetchJsonResponse) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (old = resolve)));
    const before = status();
    await moveTo(recent);

    recent = [running({ requestedAt: at(4) })];
    trackReportRequested("sheet", { type: "signInSheet", format: "pdf" }, 0);
    await mutated("/api/reports/sheet/rerun");
    await act(async () => old(fetchJsonResponse(before)));

    expect(ends()).toEqual([]);
    expect(button()).toHaveAccessibleName("Recent reports: 1 generating");
  });

  it("records nothing for a report requested in another tab", async () => {
    recent = [running({ id: "elsewhere" })];
    await renderMenu();
    await moveTo([ready({ id: "elsewhere" })]);
    expect(ends()).toEqual([]);
  });
});

describe("how often it checks", () => {
  beforeEach(() => jest.useFakeTimers());
  const wait = (ms: number) =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });

  it("checks once when nothing is running, and every 5 s while something is", async () => {
    await renderMenu();
    await wait(120_000);
    expect(checks()).toBe(1);

    recent = [running()];
    await mutated("/api/generateReport");
    expect(checks()).toBe(2);
    await wait(10_000);
    expect(checks()).toBe(4);

    recent = [ready()];
    await wait(5_000);
    await wait(60_000);
    expect(checks()).toBe(5);
  });

  it("looks for a report again after a rerun got no answer", async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    recent = [failed()];
    await renderMenu();
    fireEvent.click(button()!);
    await flush();
    const before = checks();
    rerunAnswer = () => Promise.reject(new TypeError("Failed to fetch"));
    fireEvent.click(screen.getByRole("button", { name: /^Try again/ }));
    await flush();
    await wait(120_000);
    expect(checks() - before).toBe(4);
  });

  it("checks when the list is opened", async () => {
    recent = [ready()];
    await renderMenu();
    recent = [running({ id: "late" }), ready()];
    fireEvent.click(button()!);
    await flush();
    expect(screen.getByText(", generating")).toBeInTheDocument();
  });

  it("asks again when the check after a start fails", async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    await renderMenu();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    recent = [running()];
    await mutated("/api/generateReport");
    expect(button()).not.toBeInTheDocument();
    await wait(30_000);
    expect(button()).toHaveAccessibleName("Recent reports: 1 generating");
  });

  it("ignores other changes, and leaves the timer to the Reports page there", async () => {
    mockPathname = "/reports";
    recent = [running()];
    await renderMenu();
    await mutated("/api/committee/add");
    await wait(60_000);
    expect(checks()).toBe(1);
  });
});
