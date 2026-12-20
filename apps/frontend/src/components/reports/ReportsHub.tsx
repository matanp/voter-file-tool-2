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
import { useApiPatch } from "~/hooks/useApiMutation";
import { useReportJobsPoll } from "~/hooks/useReportJobsPoll";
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
import { GenerateReportDrawer } from "./GenerateReportDrawer";
import { NewReportMenu } from "./NewReportMenu";
import { ReportRow, type RowHandlers } from "./ReportRow";
import { RenameReportDialog } from "./RenameReportDialog";
import { DeleteReportDialog } from "./DeleteReportDialog";
import { useReportDrawerWithUrl } from "./useReportDrawer";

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
    default:
      return {
        title: "No reports yet",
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
 * notice: use that when the user didn't ask for the change.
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
   * The rename or delete dialog. Closing keeps the report and the row's
   * trigger, so the closing dialog keeps its text and can refocus the trigger.
   */
  const [dialog, setDialog] = useState<{
    kind: "rename" | "delete";
    open: boolean;
    report: HubReport;
    trigger: HTMLButtonElement | null;
  } | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  // The latest request wins, so a slow poll can't overwrite a newer filter.
  const requestSeq = useRef(0);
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
    requestSeq.current++;
    userWaiting.current = false;
  }, [initial]);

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
        setData(body);
        setPage(body.page);
        setError(false);
        // The list shrank, so the server sent its last page instead. Leave the
        // URL alone if it changed meanwhile: Back may be leaving this page.
        if (body.page !== next.page && window.location.href === startUrl) {
          replaceUrl(next.filter, body.page, window.history.state);
        }
      } catch (err) {
        if (seq !== requestSeq.current) return;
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
    [],
  );

  const current = useRef({ filter, page });
  current.current = { filter, page };

  // Back and Forward change the URL, but the router restores an older `initial`
  // or keeps the one it has. The URL wins.
  const searchParams = useSearchParams();
  useEffect(() => {
    // `searchParams` says when to look; it can lag behind quick chip clicks.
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
  }, [initial, requested, searchParams, load]);

  const reload = useCallback(
    (background = true) => load(current.current, background),
    [load],
  );

  const navigate = (nextFilter: ReportsHubFilter, nextPage: number) => {
    setFilter(nextFilter);
    setPage(nextPage);
    replaceUrl(nextFilter, nextPage);
    void load({ filter: nextFilter, page: nextPage });
    // Paging from the bottom of a long list: start the new page at its top.
    if (nextPage !== page && sectionRef.current) {
      if (sectionRef.current.getBoundingClientRect().top < 0) {
        sectionRef.current.scrollIntoView({ block: "start" });
      }
    }
  };

  // Reload the list only when a job started, finished or failed.
  useReportJobsPoll({
    signature: data.jobsSignature,
    running: data.counts.running > 0,
    onChange: () => void reload(),
  });

  const drawer = useReportDrawerWithUrl();
  const newReportRef = useRef<HTMLButtonElement>(null);
  const showNewJob = (drawerWasOpen: boolean) => {
    const shown = current.current;
    const pinsJobs = shown.filter === "all" || shown.filter === "mine";
    // Running jobs are pinned on the first page of All and Mine; go there,
    // unless the user had moved on from the drawer.
    if (!drawerWasOpen || (pinsJobs && shown.page === 1)) void reload();
    else navigate(pinsJobs ? shown.filter : "all", 1);
  };

  const setVisibility = useApiPatch<unknown, { public: boolean }>(
    "/api/reports",
  );
  const togglePublic = async (report: HubReport) => {
    const failure = "Couldn't change who can see the report";
    try {
      await setVisibility.mutate(
        { public: !report.public },
        `/api/reports/${report.id}`,
      );
      toast({
        title: report.public ? "Report is now private" : "Report is now public",
        variant: "success",
      });
      void reload();
    } catch (err) {
      console.error(failure, err);
      toast({
        title: failure,
        description: "Try again in a moment.",
        variant: "destructive",
      });
    }
  };

  const handlers: RowHandlers = {
    onRename: (report, trigger) =>
      setDialog({ kind: "rename", open: true, report, trigger }),
    onDelete: (report, trigger) =>
      setDialog({ kind: "delete", open: true, report, trigger }),
    onTogglePublic: (report) => void togglePublic(report),
    onTryAgain: (type, trigger) =>
      drawer.open(type, { returnFocusTo: trigger }),
  };
  const closeDialog = (open: boolean) => {
    if (!open) setDialog((d) => d && { ...d, open: false });
  };
  // Close now; the list catches up when the reload lands.
  const dialogDone = () => {
    closeDialog(false);
    void reload();
  };

  const { counts } = data;
  const rows = [...data.pinned, ...data.reports];
  // All and Mine pin only the newest failed jobs; point to the rest.
  const shownFailed = data.pinned.filter((r) => r.status === "FAILED").length;
  const hiddenFailed =
    data.page === 1 && (filter === "all" || filter === "mine")
      ? counts.failed - shownFailed
      : 0;
  const empty = emptyCopy(filter);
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
        stats={[
          `${counts.total} ${counts.total === 1 ? "report" : "reports"}`,
          counts.running > 0 && `${counts.running} generating`,
          counts.failed > 0 && `${counts.failed} failed`,
        ]}
        actions={
          <NewReportMenu
            fullPageLinks
            triggerRef={newReportRef}
            onPick={(type, trigger) =>
              drawer.open(type, { returnFocusTo: trigger })
            }
          >
            <Plus className="mr-1 h-4 w-4" aria-hidden />
            New report
          </NewReportMenu>
        }
      />
      <div className="border-b px-4 py-2">
        <ChipGroup aria-label="Show">
          {(Object.keys(FILTER_LABELS) as ReportsHubFilter[]).map((key) => (
            <FilterChip
              key={key}
              pressed={filter === key}
              onPressedChange={() => {
                if (filter !== key) navigate(key, 1);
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
        ) : rows.length === 0 ? (
          <StatusPanel
            size="section"
            icon={FileText}
            headingLevel="h2"
            title={empty.title}
          >
            {empty.body}
          </StatusPanel>
        ) : (
          <ul aria-label="Reports">
            {data.pinned.map((report) => (
              <ReportRow
                key={report.id}
                report={report}
                canTogglePublic={canTogglePublic}
                handlers={handlers}
              />
            ))}
            {hiddenFailed > 0 && (
              <li className="border-b border-slate-100 px-4 py-1.5 pl-11 text-xs">
                <button
                  type="button"
                  className="text-danger-fg underline-offset-2 hover:underline"
                  onClick={() => navigate("failed", 1)}
                >
                  {hiddenFailed} more failed{" "}
                  {hiddenFailed === 1 ? "report" : "reports"}
                </button>
              </li>
            )}
            {data.reports.map((report) => (
              <ReportRow
                key={report.id}
                report={report}
                canTogglePublic={canTogglePublic}
                handlers={handlers}
              />
            ))}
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
              onClick={() => navigate(filter, data.page - 1)}
            >
              <ChevronLeft className="mr-1 h-4 w-4" aria-hidden />
              Newer
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              disabled={data.page >= data.totalPages || loading}
              onClick={() => navigate(filter, data.page + 1)}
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
        onQueued={showNewJob}
        onSettled={() => void reload()}
        fallbackFocus={() => newReportRef.current}
      />
      <RenameReportDialog
        report={dialog?.kind === "rename" ? dialog.report : null}
        open={dialog?.kind === "rename" && dialog.open}
        onOpenChange={closeDialog}
        onDone={dialogDone}
        returnFocusTo={dialog?.trigger ?? null}
      />
      <DeleteReportDialog
        report={dialog?.kind === "delete" ? dialog.report : null}
        open={dialog?.kind === "delete" && dialog.open}
        onOpenChange={closeDialog}
        onDone={dialogDone}
        returnFocusTo={dialog?.trigger ?? null}
      />
    </section>
  );
}
