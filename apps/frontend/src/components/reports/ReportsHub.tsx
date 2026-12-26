"use client";

import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useSearchParams } from "next/navigation";
import { PrivilegeLevel } from "@prisma/client";
import type {
  ScopedReportData,
  ScopeReportType,
} from "@voter-file-tool/shared-validators";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  FileText,
  Plus,
} from "lucide-react";
import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";
import { ChipGroup, FilterChip } from "~/components/ui/filter-chip";
import { StatusPanel } from "~/components/ui/status-panel";
import { toast } from "~/components/ui/use-toast";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { useApiMutation } from "~/hooks/useApiMutation";
import { useReportJobsPoll } from "~/hooks/useReportJobsPoll";
import { trackReportRequested } from "~/lib/analytics";
import { readableErrorMessage, RequestTimeoutError } from "~/lib/apiError";
import { cn, hasPrivilegeFor } from "~/lib/utils";
import {
  reportsHubQuerySchema,
  type ReportsHubQuery,
} from "~/lib/validations/reports";
import type {
  HubReport,
  ReportsHubData,
  ReportsHubFilter,
} from "~/lib/reportsHub";
import { DeleteReportDialog } from "./DeleteReportDialog";
import { FirstReport } from "./FirstReport";
import { GenerateReportDrawer } from "./GenerateReportDrawer";
import { NewReportMenu } from "./NewReportMenu";
import { openedReports } from "./openedReports";
import {
  hasOpenableFile,
  ReportRow,
  reportDisplayTitle,
  type RowHandlers,
} from "./ReportRow";
import { useReportDrawerWithUrl } from "./useReportDrawer";
import { useReportEdits } from "./useReportEdits";

const FILTER_LABELS: Record<ReportsHubFilter, string> = {
  all: "All",
  mine: "Mine",
  public: "Public",
  failed: "Failed",
};

function emptyCopy(filter: ReportsHubFilter): { title: string; body: string } {
  switch (filter) {
    case "public":
      return {
        title: "No public reports",
        body: "Reports an Admin makes public show up here.",
      };
    case "failed":
      return { title: "No failed reports", body: "Nothing needs a retry." };
    case "mine":
      return {
        title: "No reports of your own",
        body: "Start one with New report. It shows up here while it generates.",
      };
    case "all":
      return {
        title: "No reports to show",
        body: "Start one with New report. It shows up here while it generates.",
      };
  }
}

function hubUrl(filter: ReportsHubFilter, page: number): string {
  const params = new URLSearchParams();
  if (filter !== "all") params.set("filter", filter);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `?${query}` : "";
}

/**
 * Keeps the view in the URL for reload and back, without a server round trip.
 * With a null `state`, Next's router follows the new URL, which also cancels a
 * link click that's still loading. With the current `history.state`, it doesn't
 * notice: use that when the user didn't ask for the change. `useSearchParams`
 * then keeps the old URL, so Back to it changes nothing there.
 */
function replaceUrl(
  filter: ReportsHubFilter,
  page: number,
  state: unknown = null,
): void {
  window.history.replaceState(
    state,
    "",
    `${window.location.pathname}${hubUrl(filter, page)}`,
  );
}

function sameView(a: ReportsHubQuery, b: ReportsHubQuery): boolean {
  return a.filter === b.filter && a.page === b.page;
}

/** One run of a report: a rerun keeps the id but not the time. */
function runKey(report: HubReport): string {
  return `${report.id} ${report.requestedAt}`;
}

function rerunFailureMessage(error: unknown): string {
  if (error instanceof RequestTimeoutError) {
    return "The server took too long to answer. The report may still have started, so check for it under All before you try again.";
  }
  return readableErrorMessage(error, "Try again in a moment.");
}

/**
 * The /reports page: one dense list of the user's reports and the public
 * ones, with running and failed jobs pinned on top. Polls while a job runs.
 */
export function ReportsHub({
  initial,
  requested,
}: {
  initial: ReportsHubData;
  /** The query `initial` answers. Its page can be past the end; `initial.page` can't. */
  requested: ReportsHubQuery;
}) {
  const { actingPrivilege } = useContext(GlobalContext);
  const canTogglePublic = hasPrivilegeFor(
    actingPrivilege,
    PrivilegeLevel.Admin,
  );

  const [data, setData] = useState<ReportsHubData>(initial);
  const [filter, setFilter] = useState<ReportsHubFilter>(initial.filter);
  const [page, setPage] = useState(initial.page);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  /**
   * The delete dialog. Closing keeps the report and the row's trigger, so the
   * closing dialog keeps its text and can refocus the trigger.
   */
  const [dialog, setDialog] = useState<{
    open: boolean;
    report: HubReport;
    trigger: HTMLButtonElement | null;
  } | null>(null);
  /** The one report being renamed. Kept here, so a list reload keeps the text. */
  const [renaming, setRenaming] = useState<{
    reportId: string;
    value: string;
  } | null>(null);
  /**
   * Reports the user started here, or that were generating while the page was
   * open, until they open them. Their rows say "Ready" once finished.
   */
  const [awaited, setAwaited] = useState<ReadonlySet<string>>(new Set());
  const awaitReports = useCallback((ids: string[]) => {
    const unopened = ids.filter((id) => !openedReports.has(id));
    setAwaited((prev) =>
      unopened.every((id) => prev.has(id))
        ? prev
        : new Set([...prev, ...unopened]),
    );
  }, []);
  const stopAwaiting = (id: string) => {
    openedReports.add(id);
    setAwaited((prev) => new Set([...prev].filter((other) => other !== id)));
  };
  const focusRename = useRef(false);
  const sectionRef = useRef<HTMLElement>(null);
  // The latest request wins, so a slow poll can't overwrite a newer filter.
  const requestSeq = useRef(0);
  // After a job is queued here: the request whose answer will hold it. That
  // answer, or its failure, uses it up; older answers don't.
  const queuedSeq = useRef<number | null>(null);
  // The request the list on screen answers.
  const dataSeq = useRef(0);
  const answersQueue = () =>
    queuedSeq.current !== null && dataSeq.current >= queuedSeq.current;
  const edits = useReportEdits(() => void reload());
  const { listArrived } = edits;
  // The user's own request (not a background reload) hasn't been answered yet.
  const userWaiting = useRef(false);

  // A link to /reports (the header's) keeps this mounted and only passes a new
  // `initial`, so show that instead of the filter and page the user had.
  const [shownInitial, setShownInitial] = useState(initial);
  if (initial !== shownInitial) {
    setShownInitial(initial);
    setData(initial);
    setFilter(initial.filter);
    setPage(initial.page);
    setLoading(false);
    setError(false);
  }
  // Also drop a request still in flight for the old filter or page.
  useLayoutEffect(() => {
    dataSeq.current = ++requestSeq.current;
    userWaiting.current = false;
  }, [initial]);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(
    async (next: ReportsHubQuery, background = false) => {
      const seq = ++requestSeq.current;
      // A background reload that replaces the user's request answers for it.
      const silent = background && !userWaiting.current;
      const startUrl = window.location.href;
      if (!silent) {
        userWaiting.current = true;
        setLoading(true);
      }
      try {
        const params = new URLSearchParams({
          filter: next.filter,
          page: String(next.page),
        });
        const response = await fetch(`/api/reports?${params.toString()}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = (await response.json()) as ReportsHubData;
        if (seq !== requestSeq.current) return;
        dataSeq.current = seq;
        setData(body);
        listArrived();
        setPage(body.page);
        setError(false);
        // The list shrank, so the server sent its last page instead. Leave the
        // URL alone if it changed meanwhile, as Back may be leaving this page,
        // or if this page is gone.
        if (
          mounted.current &&
          body.page !== next.page &&
          window.location.href === startUrl
        ) {
          replaceUrl(next.filter, body.page, window.history.state);
        }
      } catch (err) {
        if (seq !== requestSeq.current) return;
        if (queuedSeq.current !== null && seq >= queuedSeq.current) {
          queuedSeq.current = null;
        }
        console.error("Error loading reports:", err);
        // A failed background poll keeps the list it has.
        if (!silent) setError(true);
      } finally {
        if (seq === requestSeq.current) {
          userWaiting.current = false;
          setLoading(false);
        }
      }
    },
    [listArrived],
  );

  const current = useRef({ filter, page });
  current.current = { filter, page };

  // Back and Forward change the URL, but the router restores an older `initial`
  // or keeps the one it has. The URL wins.
  const searchParams = useSearchParams();
  const followUrl = useCallback(() => {
    const url = reportsHubQuerySchema.parse(
      Object.fromEntries(new URLSearchParams(window.location.search)),
    );
    const shown = current.current;
    if (sameView(url, shown)) return;
    // Past the end, the server sends the last page: that's already the answer.
    if (sameView(url, requested) && sameView(shown, initial)) return;
    setFilter(url.filter);
    setPage(url.page);
    void load(url);
  }, [initial, requested, load]);
  // `searchParams` says when to look; it can lag behind quick chip clicks.
  useEffect(followUrl, [followUrl, searchParams]);
  // It can also miss a Back: see `replaceUrl`.
  useEffect(() => {
    const onPopState = () => {
      if (window.location.pathname === "/reports") followUrl();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [followUrl]);

  const reload = useCallback(
    (background = true) => load(current.current, background),
    [load],
  );

  const navigate = (
    nextFilter: ReportsHubFilter,
    nextPage: number,
    historyState: unknown = null,
  ) => {
    setFilter(nextFilter);
    setPage(nextPage);
    replaceUrl(nextFilter, nextPage, historyState);
    const loaded = load({ filter: nextFilter, page: nextPage });
    // Paging from the bottom of a long list: start the new page at its top.
    if (nextPage !== page && sectionRef.current) {
      if (sectionRef.current.getBoundingClientRect().top < 0) {
        sectionRef.current.scrollIntoView({ block: "start" });
      }
    }
    return loaded;
  };

  useEffect(() => {
    awaitReports(data.runningIds);
  }, [data.runningIds, awaitReports]);

  // Reload the list only when a job started, finished or failed.
  useReportJobsPoll({
    signature: data.jobsSignature,
    running: data.counts.running > 0,
    onChange: () => void reload(),
  });

  const drawer = useReportDrawerWithUrl();
  // The header's New report, or FirstReport's while the list is empty.
  const newReportRef = useRef<HTMLButtonElement>(null);
  /** Settles once the list has been asked for again, whether or not that worked. */
  const showNewJob = async (
    reportId: string,
    userWaited: boolean,
    historyState: unknown = null,
  ) => {
    // A quick job can finish before the list ever shows it generating.
    awaitReports([reportId]);
    const shown = current.current;
    const pinsJobs = shown.filter === "all" || shown.filter === "mine";
    // Running jobs are pinned on the first page of All and Mine; go there,
    // unless the user had moved on while the job was starting.
    const loaded =
      !userWaited || (pinsJobs && shown.page === 1)
        ? reload()
        : navigate(pinsJobs ? shown.filter : "all", 1, historyState);
    // Both start their request at once.
    queuedSeq.current = requestSeq.current;
    await loaded;
  };
  const openDrawer = (
    type: ScopeReportType,
    trigger: HTMLButtonElement | null,
    options: ScopedReportData | null = null,
  ) => drawer.open(type, { returnFocusTo: trigger, options });

  /** Runs with a rerun on its way, until the list request that follows it ends. */
  const [rerunning, setRerunning] = useState<ReadonlySet<string>>(new Set());
  const { mutate: requestRerun } = useApiMutation<{ reportId: string }>(
    "/api/reports",
  );
  const rerun = async (
    report: HubReport,
    options: ScopedReportData,
    trigger: HTMLButtonElement,
  ) => {
    const key = runKey(report);
    const clickedOn = current.current;
    const notRerunning = () =>
      setRerunning((prev) => new Set([...prev].filter((k) => k !== key)));
    setRerunning((prev) => new Set([...prev, key]));
    try {
      await requestRerun(undefined, `/api/reports/${report.id}/rerun`);
    } catch (err) {
      console.error("Couldn't run the report again", err);
      toast({
        title: "Couldn't run the report again",
        description: rerunFailureMessage(err),
        variant: "destructive",
      });
      if (!mounted.current) return;
      notRerunning();
      // It may have started anyway, or in another tab.
      void reload();
      return;
    }
    trackReportRequested(report.id, options);
    // Gone with the page: a late answer mustn't change the next one's URL.
    if (!mounted.current) return;
    // The button goes away once the row is generating.
    if (document.activeElement === trigger) newReportRef.current?.focus();
    // The router's own state, so a link clicked meanwhile keeps loading.
    await showNewJob(
      report.id,
      sameView(clickedOn, current.current),
      window.history.state,
    );
    notRerunning();
  };

  const togglePublic = async (report: HubReport) => {
    try {
      await edits.save(report.id, { public: !report.public });
      toast({
        title: report.public ? "Report is now private" : "Report is now public",
        variant: "success",
      });
    } catch (err) {
      const failure = "Couldn't change who can see the report";
      console.error(failure, err);
      toast({
        title: failure,
        description: `"${reportDisplayTitle(report)}" is still ${report.public ? "public" : "private"}.`,
        variant: "destructive",
      });
    }
  };

  const isJustFinished = (report: HubReport) =>
    report.status === "COMPLETED" && awaited.has(report.id);
  // Where jobs are pinned, a "Ready" report keeps the place it had while
  // generating, above the failed ones, until it's opened.
  const viewPinsJobs =
    data.page === 1 && (data.filter === "all" || data.filter === "mine");
  const keepsPlace = (report: HubReport) =>
    viewPinsJobs && isJustFinished(report) && hasOpenableFile(report);
  // The server reads running, failed and finished reports at once, so one that
  // changes in between can be listed twice. They come in that order, and the
  // last copy wins: a report marked lost can still finish.
  const lastCopy = new Map(
    [...data.pinned, ...data.reports].map((r) => [r.id, r]),
  );
  const pinned = data.pinned.filter((r) => lastCopy.get(r.id) === r);
  const failedPins = pinned.filter((r) => r.status === "FAILED");
  const topRows = [
    ...pinned.filter((r) => r.status !== "FAILED"),
    ...data.reports.filter(keepsPlace),
  ].sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt));
  const otherRows = data.reports.filter((r) => !keepsPlace(r));
  const rows = [...topRows, ...failedPins, ...otherRows];
  // For a save that fails later, after other renders.
  const latest = useRef({ rows, renaming });
  latest.current = { rows: error ? [] : rows, renaming };
  /** The newest name saved for each report, by report id. */
  const newestRename = useRef(new Map<string, symbol>());

  const startRename = (report: HubReport, value: string) => {
    focusRename.current = true;
    setRenaming({ reportId: report.id, value });
  };
  /** True once after `startRename`: an input that a reload brings back leaves focus alone. */
  const takeRenameFocus = () => {
    const take = focusRename.current;
    focusRename.current = false;
    return take;
  };
  const rename = async (report: HubReport, title: string) => {
    const thisRename = Symbol(title);
    newestRename.current.set(report.id, thisRename);
    setRenaming(null);
    try {
      await edits.save(report.id, { title });
    } catch (err) {
      console.error("Couldn't rename the report", err);
      toast({
        title: "Couldn't rename the report",
        description: `"${title}" wasn't saved.`,
        variant: "destructive",
      });
      // Bring the text back, unless that replaces another draft or a newer
      // name for this report. If the list doesn't show the row now, the text
      // waits there, and doesn't take focus when the row returns.
      if (
        latest.current.renaming === null &&
        newestRename.current.get(report.id) === thisRename
      ) {
        focusRename.current = latest.current.rows.some(
          (r) => r.id === report.id,
        );
        setRenaming({ reportId: report.id, value: title });
      }
    }
  };

  const handlers: RowHandlers = {
    onRenameStart: startRename,
    onRenameChange: (value) => setRenaming((r) => r && { ...r, value }),
    onRenameSave: (report, title) => void rename(report, title),
    onRenameCancel: () => setRenaming(null),
    onDelete: (report, trigger) => setDialog({ open: true, report, trigger }),
    onTogglePublic: (report) => void togglePublic(report),
    onRerun: (report, options, trigger) => void rerun(report, options, trigger),
    onOpenForm: openDrawer,
    onOpened: (report) => stopAwaiting(report.id),
  };
  const closeDialog = (open: boolean) => {
    if (!open) setDialog((d) => d && { ...d, open: false });
  };
  // Close now; the list catches up when the reload lands.
  const dialogDone = () => {
    closeDialog(false);
    void reload();
  };
  const renderRow = (report: HubReport) => (
    <ReportRow
      key={report.id}
      report={edits.apply(report)}
      justFinished={isJustFinished(report)}
      rerunning={rerunning.has(runKey(report))}
      canTogglePublic={canTogglePublic}
      renameValue={renaming?.reportId === report.id ? renaming.value : null}
      takeRenameFocus={takeRenameFocus}
      handlers={handlers}
    />
  );

  const { counts } = data;
  const noReports =
    rows.length === 0 &&
    counts.total === 0 &&
    counts.running === 0 &&
    counts.failed === 0;
  // A drawer queued from FirstReport can hand focus to its New report just
  // before the new job replaces it; move focus to the header's. Only after
  // a queue here: a job from another tab mustn't move focus.
  const hadNoReports = useRef(noReports);
  useLayoutEffect(() => {
    const was = hadNoReports.current;
    hadNoReports.current = noReports;
    if (was === noReports) return;
    const queued = answersQueue();
    if (!queued || noReports) return;
    const active = document.activeElement;
    if (!active || active === document.body) newReportRef.current?.focus();
  }, [noReports]);
  // After the effect above has read it: an answer to the queue that came back
  // still empty, or wasn't empty before, doesn't leave it for a later poll.
  useLayoutEffect(() => {
    if (answersQueue()) queuedSeq.current = null;
  }, [data]);
  // All and Mine pin only the newest failed jobs; point to the rest. The count
  // includes a failed copy dropped above, so subtract what the server sent.
  const sentFailed = data.pinned.filter((r) => r.status === "FAILED").length;
  const hiddenFailed =
    data.page === 1 && (filter === "all" || filter === "mine")
      ? counts.failed - sentFailed
      : 0;
  // The filter the list answers, which a chip click is ahead of.
  const empty = emptyCopy(data.filter);
  const firstShown = (data.page - 1) * data.pageSize + 1;

  return (
    <section
      ref={sectionRef}
      className="overflow-hidden rounded-md border bg-card"
    >
      <PageHeader
        variant="compact"
        title="Reports"
        liveStats
        stats={
          noReports
            ? []
            : [
                `${counts.total} ${counts.total === 1 ? "report" : "reports"}`,
                counts.running > 0 && `${counts.running} generating`,
                counts.failed > 0 && `${counts.failed} failed`,
              ]
        }
        // `FirstReport` has its own, next to the report types.
        actions={
          noReports && !error ? null : (
            <NewReportMenu
              fullPageLinks
              triggerRef={newReportRef}
              onPick={openDrawer}
            >
              <Plus className="mr-1 h-4 w-4" aria-hidden />
              New report
            </NewReportMenu>
          )
        }
      />
      {!noReports && (
        <div className="border-b px-4 py-2">
          <ChipGroup aria-label="Show">
            {(Object.keys(FILTER_LABELS) as ReportsHubFilter[])
              .filter(
                (key) =>
                  key !== "failed" || counts.failed > 0 || filter === "failed",
              )
              .map((key) => (
                <FilterChip
                  key={key}
                  pressed={filter === key}
                  onPressedChange={() => {
                    if (filter !== key) void navigate(key, 1);
                  }}
                  count={
                    key === "failed" && counts.failed > 0
                      ? counts.failed
                      : undefined
                  }
                >
                  {FILTER_LABELS[key]}
                </FilterChip>
              ))}
          </ChipGroup>
        </div>
      )}

      <div
        aria-busy={loading}
        className={cn("transition-opacity", loading && "opacity-60")}
      >
        {error ? (
          <StatusPanel
            size="section"
            icon={AlertCircle}
            tone="danger"
            headingLevel="h2"
            role="alert"
            title="Couldn't load reports"
            action={
              <Button variant="outline" onClick={() => void reload(false)}>
                Try again
              </Button>
            }
          >
            Try again in a moment.
          </StatusPanel>
        ) : noReports ? (
          <FirstReport triggerRef={newReportRef} onPick={openDrawer} />
        ) : rows.length === 0 ? (
          <StatusPanel
            size="section"
            icon={FileText}
            headingLevel="h2"
            title={empty.title}
            action={
              data.filter !== "all" && (
                <Button
                  variant="outline"
                  onClick={() => {
                    void navigate("all", 1);
                    // This button goes away; "All" is the first chip.
                    sectionRef.current
                      ?.querySelector<HTMLElement>("[aria-pressed]")
                      ?.focus();
                  }}
                >
                  Show all reports
                </Button>
              )
            }
          >
            {empty.body}
          </StatusPanel>
        ) : (
          <ul aria-label="Reports">
            {/* One keyed array, so a row that moves isn't mounted again and
                keeps its focus and open menu. */}
            {[
              ...topRows.map(renderRow),
              ...failedPins.map(renderRow),
              hiddenFailed > 0 && (
                <li
                  key="more-failed"
                  className="border-b border-slate-100 px-4 py-1.5 pl-11 text-xs"
                >
                  <button
                    type="button"
                    className="text-danger-fg underline-offset-2 hover:underline"
                    onClick={() => void navigate("failed", 1)}
                  >
                    {hiddenFailed} more failed{" "}
                    {hiddenFailed === 1 ? "report" : "reports"}
                  </button>
                </li>
              ),
              ...otherRows.map(renderRow),
            ]}
          </ul>
        )}
      </div>

      {!error && data.totalPages > 1 && (
        <nav
          aria-label="Pages"
          className="flex items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground"
        >
          <span className="tabular-nums">
            {firstShown}–
            {Math.min(firstShown + data.reports.length - 1, data.reportCount)}{" "}
            of {data.reportCount} {filter === "failed" ? "failed" : "finished"}
          </span>
          <div className="flex gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              disabled={data.page <= 1 || loading}
              onClick={() => void navigate(filter, data.page - 1)}
            >
              <ChevronLeft className="mr-1 h-4 w-4" aria-hidden />
              Newer
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              disabled={data.page >= data.totalPages || loading}
              onClick={() => void navigate(filter, data.page + 1)}
            >
              Older
              <ChevronRight className="ml-1 h-4 w-4" aria-hidden />
            </Button>
          </div>
        </nav>
      )}

      <GenerateReportDrawer
        request={drawer.request}
        onClose={drawer.close}
        onQueued={(id, wasOpen) => void showNewJob(id, wasOpen)}
        onSettled={() => void reload()}
        onOpened={stopAwaiting}
        fallbackFocus={() => newReportRef.current}
      />
      <DeleteReportDialog
        report={dialog?.report ?? null}
        open={dialog?.open ?? false}
        onOpenChange={closeDialog}
        onDone={dialogDone}
        returnFocusTo={dialog?.trigger ?? null}
      />
    </section>
  );
}
