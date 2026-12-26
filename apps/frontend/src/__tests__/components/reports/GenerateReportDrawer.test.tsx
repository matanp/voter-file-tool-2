/**
 * The Generate report drawer where it's mounted: on /reports (`ReportsHub`)
 * and in the committees workspace header. The form's own fields and payloads
 * are covered in ScopedReportForm.test.tsx.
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
import { PrivilegeLevel } from "@prisma/client";
import { CommitteeWorkspaceHeader } from "~/app/committees/workspace/CommitteeWorkspaceHeader";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { openedReports } from "~/components/reports/openedReports";
import { ReportsHub } from "~/components/reports/ReportsHub";
import type { ReportScopeDefault } from "~/components/reports/ScopedReportForm";
import {
  SCOPE_REPORT_UI,
  SCOPE_REPORT_UI_ORDER,
} from "~/components/reports/scopeReportUiRegistry";
import { Toaster } from "~/components/ui/toaster";
import type { ScopedReportFormData } from "~/lib/loadScopedReportFormData";
import type { HubReport, ReportsHubData } from "~/lib/reportsHub";
import {
  fetchJsonResponse,
  installFetchMock,
  mockRealPrivilegeHierarchy,
  type FetchJsonResponse,
} from "../../utils/mocks";

jest.mock("~/components/providers/GlobalContext", () => ({
  GlobalContext: React.createContext({
    actingPrivilege: "ReadAccess",
    setActingPrivilege: () => undefined,
  }),
}));

// Next's hook follows replaceState and Back; here, `popstate` stands in for both.
jest.mock("next/navigation", () => ({
  useSearchParams: () => {
    const search = React.useSyncExternalStore(
      (notify) => {
        window.addEventListener("popstate", notify);
        return () => window.removeEventListener("popstate", notify);
      },
      () => window.location.search,
    );
    return React.useMemo(() => new URLSearchParams(search), [search]);
  },
}));

jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: jest.fn() },
}));

type TrackerProps = {
  reportId: string;
  onComplete: (url: string) => void;
  onError: (message: string) => void;
};
const mockTrackers = new Map<string, TrackerProps>();
jest.mock("~/app/components/ReportStatusTracker", () => ({
  ReportStatusTracker: (props: TrackerProps) => {
    mockTrackers.set(props.reportId, props);
    return null;
  },
}));

const ADMIN_FORM: ScopedReportFormData = {
  privilegeLevel: PrivilegeLevel.Admin,
  committeeLists: [
    { cityTown: "ROCHESTER", legDistrict: 17 },
    { cityTown: "ROCHESTER", legDistrict: 18 },
    { cityTown: "GREECE", legDistrict: 50 },
  ],
  leaderAssignments: [],
};
const LEADER_FORM: ScopedReportFormData = {
  privilegeLevel: PrivilegeLevel.Leader,
  committeeLists: [{ cityTown: "ROCHESTER", legDistrict: 17 }],
  leaderAssignments: [{ cityTown: "ROCHESTER", legDistrict: 17 }],
};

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

/** The hub as the page renders it: `initial` is the view the URL asks for. */
function Hub({ initial }: { initial: ReportsHubData }) {
  return <ReportsHub initial={initial} requested={initial} />;
}

const NEW_JOB: HubReport = {
  id: "new-job",
  title: "Committee Roster - December 19, 2026",
  reportType: "CommitteeReport",
  status: "PROCESSING",
  fileType: null,
  hasFile: false,
  public: false,
  mine: true,
  author: null,
  requestedAt: "2026-12-19T15:00:00.000Z",
  importStats: null,
  lost: false,
  refusal: null,
  options: null,
};

/** Every request the drawer and the hub make; each test overrides what it needs. */
function serve({
  form = () => fetchJsonResponse(ADMIN_FORM),
  generate = () => fetchJsonResponse({ reportId: "new-job", jobsAhead: 0 }),
  listReady = Promise.resolve(),
}: {
  form?: () => FetchJsonResponse | Promise<FetchJsonResponse>;
  generate?: () => FetchJsonResponse | Promise<FetchJsonResponse>;
  /** Holds the list's answer until it resolves. */
  listReady?: Promise<void>;
} = {}) {
  const sent: unknown[] = [];
  const listQueries: string[] = [];
  const fetchMock = installFetchMock(async (input, init) => {
    const url = new URL(input as string, "http://localhost");
    switch (url.pathname) {
      case "/api/reports/formOptions":
        return form();
      case "/api/generateReport":
        sent.push(JSON.parse(String(init?.body)));
        return generate();
      case "/api/reports":
        listQueries.push(url.search);
        await listReady;
        return fetchJsonResponse(
          hubData({
            pinned: [NEW_JOB],
            jobsSignature: "new-job|0",
            runningIds: ["new-job"],
            counts: { total: 1, running: 1, failed: 0 },
          }),
        );
      default:
        return new Promise<FetchJsonResponse>(() => undefined);
    }
  });
  return { sent, listQueries, fetchMock };
}

function renderAs(actingPrivilege: PrivilegeLevel, node: React.ReactNode) {
  return render(
    <GlobalContext.Provider
      value={{ actingPrivilege, setActingPrivilege: jest.fn() }}
    >
      {node}
      <Toaster />
    </GlobalContext.Provider>,
  );
}

const menuButton = (name: string) => screen.getByRole("button", { name });

async function pick(button: string, item: RegExp) {
  await userEvent.click(menuButton(button));
  await userEvent.click(screen.getByRole("menuitem", { name: item }));
  return screen.findByRole("dialog");
}

beforeEach(() => {
  window.history.replaceState(null, "", "/reports");
  mockTrackers.clear();
  openedReports.clear();
  mockRealPrivilegeHierarchy();
});

describe("on /reports", () => {
  it.each(SCOPE_REPORT_UI_ORDER)("opens the %s form", async (type) => {
    serve();
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const title = SCOPE_REPORT_UI[type].gridTitle;
    const dialog = await pick("New report", new RegExp(`^${title}`));

    expect(dialog).toHaveAccessibleName(title);
    expect(
      await within(dialog).findByRole("button", { name: /^Generate/ }),
    ).toBeEnabled();
  });

  it("Edit options opens the form filled in with what the report was made with", async () => {
    const { sent } = serve();
    const failed: HubReport = {
      ...NEW_JOB,
      id: "failed",
      status: "FAILED",
      options: {
        type: "committeeRoster",
        name: "LD 18 roster",
        format: "xlsx",
        scope: "jurisdiction",
        cityTown: "ROCHESTER",
        legDistrict: 18,
        includeFields: ["email"],
        xlsxConfig: {
          includeCompoundFields: {
            name: true,
            address: false,
            mailingAddress: true,
          },
        },
      },
    };
    renderAs(
      PrivilegeLevel.Admin,
      <Hub initial={hubData({ pinned: [failed] })} />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: /^Edit options/ }),
    );
    const dialog = await screen.findByRole("dialog");

    expect(await within(dialog).findByLabelText("Report Name")).toHaveValue(
      "LD 18 roster",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Generate Report" }),
    );
    await waitFor(() => expect(sent).toEqual([failed.options]));
  });

  it("on submit closes, toasts, and shows the job at the top of the list", async () => {
    const { sent } = serve();
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Committee Roster/);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Generate Report" }),
    );

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(sent).toEqual([
      expect.objectContaining({ type: "committeeRoster", scope: "countywide" }),
    ]);
    expect(screen.getByText("Report queued")).toBeInTheDocument();
    const rows = within(
      await screen.findByRole("list", { name: "Reports" }),
    ).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Generating…");
    expect(menuButton("New report")).toHaveFocus();
  });

  it("keeps focus on New report when the first job replaces the empty page late", async () => {
    let release = () => undefined as void;
    serve({ listReady: new Promise<void>((resolve) => (release = resolve)) });
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Committee Roster/);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Generate Report" }),
    );
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    // The empty page's New report has focus while the list is on its way.
    expect(menuButton("New report")).toHaveFocus();

    await act(async () => release());

    await screen.findByRole("list", { name: "Reports" });
    expect(menuButton("New report")).toHaveFocus();
  });

  it("leaves focus alone when a job from elsewhere replaces the empty page", async () => {
    installFetchMock(async (input) => {
      const url = new URL(input as string, "http://localhost");
      if (url.pathname === "/api/reports/status") {
        return fetchJsonResponse({ signature: "new-job|0" });
      }
      if (url.pathname === "/api/reports") {
        return fetchJsonResponse(
          hubData({
            pinned: [NEW_JOB],
            jobsSignature: "new-job|0",
            runningIds: ["new-job"],
            counts: { total: 1, running: 1, failed: 0 },
          }),
        );
      }
      return new Promise<FetchJsonResponse>(() => undefined);
    });
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    expect(document.body).toHaveFocus();

    // Coming back to the tab checks for jobs started elsewhere.
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await screen.findByRole("list", { name: "Reports" });
    expect(document.body).toHaveFocus();
  });

  it.each([
    ["fails", () => fetchJsonResponse({}, 500)],
    ["comes back empty", () => fetchJsonResponse(hubData())],
  ])(
    "leaves focus alone on a later refill when the reload after queuing %s",
    async (_, firstList) => {
      let listCalls = 0;
      installFetchMock(async (input) => {
        const url = new URL(input as string, "http://localhost");
        switch (url.pathname) {
          case "/api/reports/formOptions":
            return fetchJsonResponse(ADMIN_FORM);
          case "/api/generateReport":
            return fetchJsonResponse({ reportId: "new-job", jobsAhead: 0 });
          case "/api/reports/status":
            return fetchJsonResponse({ signature: "new-job|0" });
          case "/api/reports":
            listCalls++;
            return listCalls === 1
              ? firstList()
              : fetchJsonResponse(
                  hubData({
                    pinned: [NEW_JOB],
                    jobsSignature: "new-job|0",
                    runningIds: ["new-job"],
                    counts: { total: 1, running: 1, failed: 0 },
                  }),
                );
          default:
            return new Promise<FetchJsonResponse>(() => undefined);
        }
      });
      renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
      const dialog = await pick("New report", /^Committee Roster/);
      await userEvent.click(
        await within(dialog).findByRole("button", { name: "Generate Report" }),
      );
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      await waitFor(() => expect(listCalls).toBe(1));
      expect(
        screen.queryByRole("list", { name: "Reports" }),
      ).not.toBeInTheDocument();
      // The user clicks away from the page's buttons.
      (document.activeElement as HTMLElement).blur();

      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

      await screen.findByRole("list", { name: "Reports" });
      expect(document.body).toHaveFocus();
    },
  );

  it("still moves focus when an older empty answer lands just after queuing", async () => {
    let releaseOld = () => undefined as void;
    const oldHeld = new Promise<void>((resolve) => (releaseOld = resolve));
    let releaseQueue = () => undefined as void;
    const queueHeld = new Promise<void>((resolve) => (releaseQueue = resolve));
    let releaseNew = () => undefined as void;
    const newHeld = new Promise<void>((resolve) => (releaseNew = resolve));
    let listCalls = 0;
    installFetchMock(async (input) => {
      const url = new URL(input as string, "http://localhost");
      switch (url.pathname) {
        case "/api/reports/formOptions":
          return fetchJsonResponse(ADMIN_FORM);
        case "/api/generateReport":
          await queueHeld;
          return fetchJsonResponse({ reportId: "new-job", jobsAhead: 0 });
        case "/api/reports/status":
          return fetchJsonResponse({ signature: "other|0" });
        case "/api/reports":
          listCalls++;
          if (listCalls === 1) {
            await oldHeld;
            return fetchJsonResponse(hubData({ jobsSignature: "other|0" }));
          }
          await newHeld;
          return fetchJsonResponse(
            hubData({
              pinned: [NEW_JOB],
              jobsSignature: "new-job|0",
              runningIds: ["new-job"],
              counts: { total: 1, running: 1, failed: 0 },
            }),
          );
        default:
          return new Promise<FetchJsonResponse>(() => undefined);
      }
    });
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Committee Roster/);
    // A background reload is on its way when the report is queued.
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(listCalls).toBe(1));
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Generate Report" }),
    );

    // The old answer passes its check, then the queue lands, before React
    // commits the old answer.
    await act(async () => {
      releaseOld();
      for (let i = 0; i < 20; i++) await Promise.resolve();
      releaseQueue();
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await waitFor(() => expect(listCalls).toBe(2));
    // The old answer has committed; now the one with the job lands.
    await act(async () => releaseNew());

    await screen.findByRole("list", { name: "Reports" });
    expect(menuButton("New report")).toHaveFocus();
  });

  it("goes back to All from a filter that doesn't show running jobs", async () => {
    window.history.replaceState(null, "", "/reports?filter=public");
    const { listQueries } = serve();
    renderAs(
      PrivilegeLevel.Admin,
      <Hub initial={hubData({ filter: "public" })} />,
    );
    const dialog = await pick("New report", /^Committee Roster/);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Generate Report" }),
    );

    expect(await screen.findByText("Generating…")).toBeInTheDocument();
    expect(listQueries).toEqual(["?filter=all&page=1"]);
    expect(menuButton("All")).toHaveAttribute("aria-pressed", "true");
  });

  it("says when the report is ready, with a link to the file, and reloads the list", async () => {
    const { listQueries } = serve();
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Sign-In Sheet/);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Generate PDF" }),
    );
    await waitFor(() => expect(mockTrackers.has("new-job")).toBe(true));
    await waitFor(() => expect(listQueries).toHaveLength(1));

    act(() =>
      mockTrackers.get("new-job")?.onComplete("https://signed.example"),
    );

    // The app's own route, which checks access and signs the file on each click.
    expect(await screen.findByRole("link", { name: "Open" })).toHaveAttribute(
      "href",
      "/api/reports/new-job/file?disposition=inline",
    );
    await waitFor(() => expect(listQueries).toHaveLength(2));
  });

  describe("marking the finished report as Ready", () => {
    const DONE: HubReport = {
      ...NEW_JOB,
      status: "COMPLETED",
      fileType: "PDF",
      hasFile: true,
    };
    const OLD: HubReport = { ...DONE, id: "old", title: "Older roster" };
    const running = hubData({
      pinned: [NEW_JOB],
      reports: [OLD],
      jobsSignature: "new-job|0",
      runningIds: ["new-job"],
      counts: { total: 2, running: 1, failed: 0 },
    });
    const finished = hubData({
      reports: [DONE, OLD],
      counts: { total: 2, running: 0, failed: 0 },
    });

    /** Answers the list with each of `lists` in turn, then the last again. */
    function serveLists(...lists: ReportsHubData[]) {
      installFetchMock(async (input) => {
        const url = new URL(input as string, "http://localhost");
        switch (url.pathname) {
          case "/api/reports/formOptions":
            return fetchJsonResponse(ADMIN_FORM);
          case "/api/generateReport":
            return fetchJsonResponse({ reportId: "new-job", jobsAhead: 0 });
          case "/api/reports/status":
            return fetchJsonResponse({ signature: "|0" });
          case "/api/reports":
            return fetchJsonResponse(
              lists.length > 1 ? lists.shift() : lists[0],
            );
          default:
            return new Promise<FetchJsonResponse>(() => undefined);
        }
      });
    }
    async function generate() {
      const dialog = await pick("New report", /^Committee Roster/);
      await userEvent.click(
        await within(dialog).findByRole("button", { name: "Generate Report" }),
      );
      await waitFor(() => expect(mockTrackers.has("new-job")).toBe(true));
    }
    const rowOf = (title: string) => screen.getByTitle(title).closest("li")!;
    const ignoreNavigation = () =>
      window.addEventListener("click", (event) => event.preventDefault(), {
        once: true,
      });

    it("marks only the new one, until it's opened from its row", async () => {
      serveLists(running, finished);
      renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
      await generate();
      await screen.findByText("Generating…");
      expect(screen.queryByText("Ready")).not.toBeInTheDocument();

      act(() => mockTrackers.get("new-job")?.onComplete(""));

      const badge = await screen.findByText("Ready");
      expect(rowOf(DONE.title!)).toContainElement(badge);
      expect(screen.getAllByText("Ready")).toHaveLength(1);

      ignoreNavigation();
      await userEvent.click(
        screen.getByRole("link", { name: `Open ${DONE.title}` }),
      );
      expect(screen.queryByText("Ready")).not.toBeInTheDocument();
    });

    it("marks one that finished before the list showed it generating, until it's opened from the toast", async () => {
      serveLists(finished);
      renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
      await generate();
      await screen.findByText("Ready");

      act(() => mockTrackers.get("new-job")?.onComplete(""));
      const toastLink = await screen.findByRole("link", {
        name: /^(Open|Download)$/,
      });
      ignoreNavigation();
      await userEvent.click(toastLink);

      expect(screen.queryByText("Ready")).not.toBeInTheDocument();
    });

    it("marks one that was already generating when the page loaded", async () => {
      serveLists(finished);
      renderAs(PrivilegeLevel.Admin, <Hub initial={running} />);

      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

      const badge = await screen.findByText("Ready");
      expect(rowOf(DONE.title!)).toContainElement(badge);
    });

    it("marks one that was generating on a view that doesn't list it", async () => {
      serveLists({ ...finished, filter: "public" });
      window.history.replaceState(null, "", "/reports?filter=public");
      renderAs(
        PrivilegeLevel.Admin,
        <Hub initial={{ ...running, filter: "public", pinned: [] }} />,
      );
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

      expect(await screen.findByText("Ready")).toBeInTheDocument();
    });

    it("keeps the other's mark when one of two is opened", async () => {
      const otherJob: HubReport = {
        ...NEW_JOB,
        id: "other",
        title: "Other roster",
      };
      const otherDone: HubReport = {
        ...DONE,
        id: "other",
        title: "Other roster",
      };
      serveLists(
        hubData({
          pinned: [NEW_JOB, otherJob],
          jobsSignature: "new-job,other|0",
          runningIds: ["new-job", "other"],
          counts: { total: 2, running: 2, failed: 0 },
        }),
        hubData({ reports: [DONE, otherDone] }),
      );
      renderAs(
        PrivilegeLevel.Admin,
        <Hub
          initial={hubData({
            pinned: [otherJob],
            jobsSignature: "other|0",
            runningIds: ["other"],
            counts: { total: 1, running: 1, failed: 0 },
          })}
        />,
      );
      await generate();
      await waitFor(() =>
        expect(screen.getAllByText("Generating…")).toHaveLength(2),
      );
      act(() => mockTrackers.get("new-job")?.onComplete(""));
      await waitFor(() => expect(screen.getAllByText("Ready")).toHaveLength(2));

      ignoreNavigation();
      await userEvent.click(
        screen.getByRole("link", { name: `Open ${DONE.title}` }),
      );
      expect(rowOf("Other roster")).toContainElement(screen.getByText("Ready"));
    });

    it.each([
      ["mounts the page again", true],
      ["keeps the page mounted", false],
    ])(
      "doesn't mark an opened report again when Back %s with old data",
      async (_, remounts) => {
        serveLists(finished);
        const view = renderAs(
          PrivilegeLevel.Admin,
          <Hub key="first" initial={running} />,
        );
        const poll = () =>
          act(() => {
            document.dispatchEvent(new Event("visibilitychange"));
          });
        poll();
        await screen.findByText("Ready");
        ignoreNavigation();
        await userEvent.click(
          screen.getByRole("link", { name: `Open ${DONE.title}` }),
        );

        view.rerender(
          <GlobalContext.Provider
            value={{
              actingPrivilege: PrivilegeLevel.Admin,
              setActingPrivilege: jest.fn(),
            }}
          >
            <Hub key={remounts ? "again" : "first"} initial={{ ...running }} />
            <Toaster />
          </GlobalContext.Provider>,
        );
        expect(screen.getByText("Generating…")).toBeInTheDocument();
        poll();
        await waitFor(() =>
          expect(screen.queryByText("Generating…")).not.toBeInTheDocument(),
        );

        expect(rowOf(DONE.title!)).toBeInTheDocument();
        expect(screen.queryByText("Ready")).not.toBeInTheDocument();
      },
    );

    it("clears on a middle click of the toast's link", async () => {
      serveLists(finished);
      renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
      await generate();
      await screen.findByText("Ready");
      act(() => mockTrackers.get("new-job")?.onComplete(""));
      const toastLink = await screen.findByRole("link", {
        name: /^(Open|Download)$/,
      });
      fireEvent(
        toastLink,
        new MouseEvent("auxclick", { bubbles: true, button: 1 }),
      );

      expect(screen.queryByText("Ready")).not.toBeInTheDocument();
    });

    it("clears on a middle click, which opens the file too", async () => {
      serveLists(finished);
      renderAs(PrivilegeLevel.Admin, <Hub initial={running} />);
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await screen.findByText("Ready");

      const link = screen.getByRole("link", { name: `Open ${DONE.title}` });
      fireEvent(link, new MouseEvent("auxclick", { bubbles: true, button: 2 }));
      expect(screen.getByText("Ready")).toBeInTheDocument();
      fireEvent(link, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
      expect(screen.queryByText("Ready")).not.toBeInTheDocument();
    });

    it("doesn't mark a voter import, which has no file to open", async () => {
      const importing: HubReport = {
        ...NEW_JOB,
        title: "November import",
        reportType: "VoterImport",
      };
      serveLists(
        hubData({
          reports: [{ ...importing, status: "COMPLETED", hasFile: true }],
        }),
      );
      renderAs(
        PrivilegeLevel.Admin,
        <Hub initial={{ ...running, pinned: [importing] }} />,
      );

      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

      await waitFor(() =>
        expect(screen.queryByText("Generating…")).not.toBeInTheDocument(),
      );
      expect(screen.queryByText("Ready")).not.toBeInTheDocument();
    });

    it("clears when the report is downloaded from its menu", async () => {
      serveLists(finished);
      renderAs(PrivilegeLevel.Admin, <Hub initial={running} />);
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await screen.findByText("Ready");

      await userEvent.click(
        screen.getByRole("button", {
          name: `More actions for ${DONE.title}`,
        }),
      );
      ignoreNavigation();
      await userEvent.click(screen.getByRole("menuitem", { name: "Download" }));

      expect(screen.queryByText("Ready")).not.toBeInTheDocument();
    });

    describe("with a failed report pinned", () => {
      const FAILED: HubReport = {
        ...NEW_JOB,
        id: "failed",
        title: "Failed roster",
        status: "FAILED",
        requestedAt: "2026-12-19T12:00:00.000Z",
      };
      const OLDER_JOB: HubReport = {
        ...NEW_JOB,
        id: "older-job",
        title: "Older job",
        requestedAt: "2026-12-19T14:00:00.000Z",
      };
      const counts = { total: 3, running: 1, failed: 5 };
      const order = () =>
        within(screen.getByRole("list", { name: "Reports" }))
          .getAllByRole("listitem")
          .map(
            (row) =>
              row.querySelector("[title]")?.getAttribute("title") ??
              row.textContent,
          );
      const poll = () =>
        act(() => {
          document.dispatchEvent(new Event("visibilitychange"));
        });

      it("keeps a Ready report's row in place until it's opened, then files it under the failed ones", async () => {
        serveLists({
          ...finished,
          pinned: [OLDER_JOB, FAILED],
          runningIds: ["older-job"],
          counts,
        });
        renderAs(
          PrivilegeLevel.Admin,
          <Hub
            initial={{
              ...running,
              pinned: [NEW_JOB, OLDER_JOB, FAILED],
              runningIds: ["new-job", "older-job"],
              counts: { ...counts, running: 2 },
            }}
          />,
        );
        const before = order();
        const row = rowOf(NEW_JOB.title!);
        expect(before).toEqual([
          NEW_JOB.title,
          "Older job",
          "Failed roster",
          "4 more failed reports",
          "Older roster",
        ]);

        poll();
        await screen.findByText("Ready");
        expect(order()).toEqual(before);
        expect(rowOf(DONE.title!)).toBe(row);

        ignoreNavigation();
        const link = screen.getByRole("link", { name: `Open ${DONE.title}` });
        await userEvent.click(link);
        expect(order()).toEqual([
          "Older job",
          "Failed roster",
          "4 more failed reports",
          NEW_JOB.title,
          "Older roster",
        ]);
        expect(link).toHaveFocus();
      });

      it("lists a report once when it finished while the server read the list", async () => {
        serveLists({
          ...finished,
          pinned: [NEW_JOB, FAILED],
          runningIds: ["new-job"],
          counts,
        });
        renderAs(
          PrivilegeLevel.Admin,
          <Hub initial={{ ...running, pinned: [NEW_JOB, FAILED], counts }} />,
        );
        poll();
        await screen.findByText("Ready");
        expect(order()).toEqual([
          NEW_JOB.title,
          "Failed roster",
          "4 more failed reports",
          "Older roster",
        ]);
      });

      it("lists a report once when it failed while the server read the list", () => {
        const failedNow: HubReport = { ...NEW_JOB, status: "FAILED" };
        serveLists(running);
        renderAs(
          PrivilegeLevel.Admin,
          <Hub
            initial={{
              ...running,
              pinned: [NEW_JOB, OLDER_JOB, failedNow, FAILED],
              counts: { ...counts, failed: 2 },
            }}
          />,
        );
        expect(order()).toEqual([
          "Older job",
          NEW_JOB.title,
          "Failed roster",
          "Older roster",
        ]);
      });

      it("lists a report once when it was marked lost but finished while the server read the list", () => {
        const lost: HubReport = { ...NEW_JOB, status: "FAILED", lost: true };
        serveLists(finished);
        renderAs(
          PrivilegeLevel.Admin,
          <Hub
            initial={{
              ...finished,
              pinned: [lost, FAILED],
              counts: { total: 2, running: 0, failed: 2 },
            }}
          />,
        );
        expect(order()).toEqual([
          "Failed roster",
          NEW_JOB.title,
          "Older roster",
        ]);
      });

      it.each([
        ["under Public", { filter: "public" }, "?filter=public"],
        ["on page 2", { page: 2, totalPages: 2 }, "?page=2"],
      ] as const)(
        "leaves a Ready report in date order %s, where jobs aren't pinned",
        async (_, view, search) => {
          const newer: HubReport = { ...OLD, title: "Newer roster" };
          serveLists({ ...finished, ...view, reports: [newer, DONE] });
          window.history.replaceState(null, "", `/reports${search}`);
          renderAs(
            PrivilegeLevel.Admin,
            <Hub
              initial={{ ...running, ...view, pinned: [], reports: [newer] }}
            />,
          );
          poll();
          await screen.findByText("Ready");
          expect(order()).toEqual(["Newer roster", NEW_JOB.title]);
        },
      );

      it("leaves a finished import, which never says Ready, under the failed ones", async () => {
        const importing: HubReport = { ...NEW_JOB, reportType: "VoterImport" };
        serveLists({
          ...finished,
          pinned: [FAILED],
          reports: [{ ...DONE, reportType: "VoterImport" }, OLD],
          counts: { ...counts, running: 0 },
        });
        renderAs(
          PrivilegeLevel.Admin,
          <Hub initial={{ ...running, pinned: [importing, FAILED], counts }} />,
        );
        poll();
        await waitFor(() =>
          expect(screen.queryByText("Generating…")).not.toBeInTheDocument(),
        );
        expect(order()[0]).toBe("Failed roster");
      });
    });

    it("doesn't mark reports that were finished when the page loaded", () => {
      serveLists(finished);
      renderAs(PrivilegeLevel.Admin, <Hub initial={finished} />);
      expect(screen.queryByText("Ready")).not.toBeInTheDocument();
    });
  });

  it("says when the job fails, without the worker's raw error", async () => {
    serve();
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Sign-In Sheet/);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Generate PDF" }),
    );
    await waitFor(() => expect(mockTrackers.has("new-job")).toBe(true));

    act(() => mockTrackers.get("new-job")?.onError("Invalid `prisma.x()`"));

    expect(
      await screen.findByText(/Failed to generate sign-in sheet/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/prisma/)).not.toBeInTheDocument();
  });

  it("keeps the form and focuses the reason when the server refuses", async () => {
    serve({
      generate: () =>
        fetchJsonResponse(
          { error: "You do not have access to the requested jurisdiction" },
          403,
        ),
    });
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Committee Roster/);
    const name = await within(dialog).findByLabelText("Report Name");
    await userEvent.clear(name);
    await userEvent.type(name, "My roster");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Generate Report" }),
    );

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(
      "You do not have access to the requested jurisdiction",
    );
    expect(alert).toHaveFocus();
    expect(name).toHaveValue("My roster");
    expect(screen.queryByText("Report queued")).not.toBeInTheDocument();
  });

  it("doesn't show a raw server error", async () => {
    serve({
      generate: () =>
        fetchJsonResponse({ error: "Internal Server Error" }, 500),
    });
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Committee Roster/);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Generate Report" }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Failed to generate committee roster. Try again in a moment.",
    );
  });

  it("still reports a job that starts after the drawer was closed", async () => {
    let answer: (response: FetchJsonResponse) => void = () => undefined;
    serve({
      generate: () => new Promise<FetchJsonResponse>((r) => (answer = r)),
    });
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Committee Roster/);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Generate Report" }),
    );
    await userEvent.keyboard("{Escape}");
    const second = await pick("New report", /^Vacancy Report/);

    act(() => answer(fetchJsonResponse({ reportId: "new-job", jobsAhead: 0 })));

    expect(await screen.findByText("Report queued")).toBeInTheDocument();
    // The drawer opened since then stays.
    expect(second).toBeInTheDocument();
  });

  it("says so when a job fails to start after the drawer was closed", async () => {
    let answer: (response: FetchJsonResponse) => void = () => undefined;
    serve({
      generate: () => new Promise<FetchJsonResponse>((r) => (answer = r)),
    });
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Committee Roster/);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Generate Report" }),
    );
    await userEvent.keyboard("{Escape}");
    act(() => answer(fetchJsonResponse({ error: "Not your committee" }, 403)));

    expect(await screen.findByText("Not your committee")).toBeInTheDocument();
  });

  it("leaves the next page's URL alone when the answer comes after leaving", async () => {
    window.history.replaceState(null, "", "/reports?filter=public");
    let answer: (response: FetchJsonResponse) => void = () => undefined;
    serve({
      generate: () => new Promise<FetchJsonResponse>((r) => (answer = r)),
    });
    const { unmount } = renderAs(
      PrivilegeLevel.Admin,
      <Hub initial={hubData({ filter: "public" })} />,
    );
    const dialog = await pick("New report", /^Committee Roster/);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Generate Report" }),
    );
    unmount();
    window.history.replaceState(null, "", "/committees?town=ROCHESTER");
    await act(async () =>
      answer(fetchJsonResponse({ reportId: "new-job", jobsAhead: 0 })),
    );

    expect(window.location.search).toBe("?town=ROCHESTER");
  });

  it("offers the file in the format that was sent, not one picked since", async () => {
    let answer: (response: FetchJsonResponse) => void = () => undefined;
    serve({
      generate: () => new Promise<FetchJsonResponse>((r) => (answer = r)),
    });
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Vacancy Report/);
    const format = await within(dialog).findByLabelText("Format");
    await userEvent.selectOptions(format, "pdf");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Generate Report" }),
    );
    await userEvent.selectOptions(format, "xlsx");
    act(() => answer(fetchJsonResponse({ reportId: "new-job", jobsAhead: 0 })));
    await waitFor(() => expect(mockTrackers.has("new-job")).toBe(true));
    act(() =>
      mockTrackers.get("new-job")?.onComplete("https://signed.example"),
    );

    expect(
      await screen.findByRole("link", { name: "Open" }),
    ).toBeInTheDocument();
  });

  it("starts focus just above the form, so Tab reaches its first field", async () => {
    serve();
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    for (const _opening of ["first, loading", "second, loaded"]) {
      menuButton("New report").focus();
      await userEvent.keyboard("{Enter}");
      await userEvent.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog");
      const name = await within(dialog).findByLabelText("Report Name");
      expect(
        within(dialog).getByRole("button", { name: "Close" }),
      ).not.toHaveFocus();
      await userEvent.tab();
      expect(name).toHaveFocus();
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
    }
  });

  it("returns focus to the menu button on Cancel and on Escape", async () => {
    serve();
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Committee Roster/);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(menuButton("New report")).toHaveFocus());

    await pick("New report", /^Committee Roster/);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(menuButton("New report")).toHaveFocus());
  });

  it("offers a retry when the form can't load", async () => {
    let calls = 0;
    serve({
      form: () =>
        ++calls === 1
          ? fetchJsonResponse({ error: "Internal Server Error" }, 500)
          : fetchJsonResponse(ADMIN_FORM),
    });
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    const dialog = await pick("New report", /^Committee Roster/);
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "Try again" }),
    );

    expect(
      await within(dialog).findByLabelText("Report Name"),
    ).toBeInTheDocument();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });
});

describe("?new= in the URL", () => {
  it("opens that form, and closing removes only that param", async () => {
    window.history.replaceState(
      null,
      "",
      "/reports?filter=mine&new=vacancyReport",
    );
    serve();
    renderAs(
      PrivilegeLevel.Admin,
      <Hub initial={hubData({ filter: "mine" })} />,
    );

    expect(
      await screen.findByRole("dialog", { name: "Vacancy Report" }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(window.location.search).toBe("?filter=mine");
    expect(menuButton("New report")).toHaveFocus();
  });

  it("closes when Back drops the param, and opens again on Forward", async () => {
    window.history.replaceState(null, "", "/reports?new=vacancyReport");
    serve();
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    await screen.findByRole("dialog");
    const go = (url: string) =>
      act(() => {
        window.history.replaceState(null, "", url);
        window.dispatchEvent(new PopStateEvent("popstate"));
      });

    go("/reports");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    go("/reports?new=vacancyReport");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("ignores a type that doesn't exist", () => {
    window.history.replaceState(null, "", "/reports?new=nope");
    serve();
    renderAs(PrivilegeLevel.Admin, <Hub initial={hubData()} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    [
      "an Admin-only report",
      "petitionOutcomesReport",
      fetchJsonResponse(LEADER_FORM),
    ],
    [
      "any report below Leader",
      "vacancyReport",
      fetchJsonResponse({ error: "no" }, 403),
    ],
  ])("refuses %s, by the server's answer", async (_case, type, form) => {
    window.history.replaceState(null, "", `/reports?new=${type}`);
    serve({ form: () => form });
    renderAs(PrivilegeLevel.Leader, <Hub initial={hubData()} />);

    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText(/Your role can't generate this report/),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: /Generate/ }),
    ).not.toBeInTheDocument();
  });
});

describe("in the committees workspace", () => {
  const header = (
    reportScope: ReportScopeDefault | null,
    hasCommittees?: boolean,
  ) => (
    <CommitteeWorkspaceHeader
      termLabel="2026–2028"
      summary={null}
      reportScope={reportScope}
      hasCommittees={hasCommittees}
    />
  );
  const LD_17: ReportScopeDefault = { cityTown: "ROCHESTER", legDistrict: 17 };

  it("starts an Admin's report on the scope on screen, and links to Reports", async () => {
    const { sent } = serve();
    renderAs(PrivilegeLevel.Admin, header(LD_17));
    const dialog = await pick("Generate report", /^Vacancy Report/);
    expect(
      await within(dialog).findByRole("combobox", {
        name: "Legislative District: 17",
      }),
    ).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Generate Report" }),
    );

    expect(
      await screen.findByRole("link", { name: "View in Reports" }),
    ).toHaveAttribute("href", "/reports");
    expect(sent).toEqual([
      expect.objectContaining({
        type: "vacancyReport",
        scope: "jurisdiction",
        cityTown: "ROCHESTER",
        legDistrict: 17,
      }),
    ]);
    await waitFor(() => expect(menuButton("Generate report")).toHaveFocus());
  });

  it("offers a Leader the meeting reports for their own committee", async () => {
    const { sent } = serve({ form: () => fetchJsonResponse(LEADER_FORM) });
    renderAs(PrivilegeLevel.Leader, header(LD_17));
    await userEvent.click(menuButton("Meeting materials"));
    expect(
      screen
        .getAllByRole("menuitem")
        .map((item) => item.firstChild?.textContent),
    ).toEqual([
      "Committee Roster",
      "Sign-In Sheet",
      "Designation Weight Summary",
    ]);
    await userEvent.click(
      screen.getByRole("menuitem", { name: /^Sign-In Sheet/ }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText("Rochester – LD 17"),
    ).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Generate PDF" }),
    );

    await waitFor(() =>
      expect(sent).toEqual([
        expect.objectContaining({
          type: "signInSheet",
          scope: "jurisdiction",
          cityTown: "ROCHESTER",
          legDistrict: 17,
        }),
      ]),
    );
  });

  it("offers nothing to a Leader without committees, nor below Leader", () => {
    const noMenu = () =>
      expect(
        screen.queryByRole("button", { name: /Meeting|Generate/ }),
      ).not.toBeInTheDocument();
    const { unmount } = renderAs(PrivilegeLevel.Leader, header(null, false));
    noMenu();
    unmount();
    renderAs(PrivilegeLevel.RequestAccess, header(LD_17));
    noMenu();
  });
});
