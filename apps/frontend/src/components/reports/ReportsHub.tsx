"use client";

import React, {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { PrivilegeLevel, ReportType } from "@prisma/client";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  RotateCw,
  XCircle,
} from "lucide-react";
import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";
import { ChipGroup, FilterChip } from "~/components/ui/filter-chip";
import { StatusBadge } from "~/components/ui/status-badge";
import { StatusPanel } from "~/components/ui/status-panel";
import {
  RowActionMenu,
  type RowActionMenuItem,
} from "~/components/ui/row-action-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { toast } from "~/components/ui/use-toast";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { useHasMounted } from "~/hooks/useHasMounted";
import { track } from "~/lib/analytics";
import { cn, hasPrivilegeFor } from "~/lib/utils";
import type {
  HubReport,
  ReportsHubData,
  ReportsHubFilter,
} from "~/lib/reportsHub";
import { formatReportType } from "./reportUtils";
import { reportFormHref } from "./reportTypeLinks";
import { NewReportMenu } from "./NewReportMenu";

/** How often to check job statuses: often while one runs, else for jobs started elsewhere. */
const POLL_RUNNING_MS = 5000;
const POLL_IDLE_MS = 30000;

/** What the status poll compares: the running jobs and how many failed. */
export function jobsSignature(runningIds: readonly string[], failed: number) {
  return `${[...runningIds].sort().join(",")}|${failed}`;
}

/**
 * The user's running job ids and failed count, from the light jobs endpoint
 * (no file lookups), so polling doesn't re-sign every file in the list.
 */
async function fetchJobsSignature(): Promise<string> {
  const response = await fetch(
    "/api/reportJobs?status=pending,processing,failed&page=1&pageSize=100",
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = (await response.json()) as {
    reports: { id: string; status: HubReport["status"] }[];
  };
  const running = body.reports
    .filter((r) => r.status === "PENDING" || r.status === "PROCESSING")
    .map((r) => r.id);
  const failed = body.reports.filter((r) => r.status === "FAILED").length;
  return jobsSignature(running, failed);
}

const FILTER_LABELS: Record<ReportsHubFilter, string> = {
  all: "All",
  mine: "Mine",
  public: "Public",
  failed: "Failed",
};

export function formatFileSize(bytes: number | null): string | null {
  if (!bytes) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Drops the " - November 18, 2026" the report forms append to default
 * names; the row has its own date column.
 */
export function shortReportTitle(title: string): string {
  return title.replace(/\s+-\s+[A-Z][a-z]+ \d{1,2}, \d{4}$/, "");
}

function formatRowDate(iso: string, now: Date): string {
  const date = new Date(iso);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

/** Asks for a download; a cross-origin URL may open in the tab instead. */
function downloadFile(url: string, title: string, fileType: string | null) {
  const link = document.createElement("a");
  link.href = url;
  link.download = `${title}.${(fileType ?? "pdf").toLowerCase()}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function StatusGlyph({ status }: { status: HubReport["status"] }) {
  if (status === "COMPLETED") {
    return (
      <span className="h-2 w-2 rounded-full bg-success-solid" aria-hidden />
    );
  }
  if (status === "FAILED") {
    return <XCircle className="h-4 w-4 text-danger-solid" aria-hidden />;
  }
  return (
    <Loader2 className="h-4 w-4 animate-spin text-info-solid" aria-hidden />
  );
}

type RowHandlers = {
  onRename: (report: HubReport, trigger: HTMLButtonElement | null) => void;
  onDelete: (report: HubReport, trigger: HTMLButtonElement | null) => void;
  onTogglePublic: (report: HubReport) => void;
};

function trackOpened(report: HubReport, via: "download" | "view") {
  track("report_downloaded", {
    report_type: report.reportType,
    // Lowercase, as report_requested's format is.
    format: (report.fileType ?? "unknown").toLowerCase(),
    via,
    ms_since_request: Date.now() - new Date(report.requestedAt).getTime(),
  });
}

function ReportRow({
  report,
  canTogglePublic,
  handlers,
}: {
  report: HubReport;
  canTogglePublic: boolean;
  handlers: RowHandlers;
}) {
  const hasMounted = useHasMounted();
  const typeLabel = formatReportType(report.reportType);
  const fullTitle = report.title?.trim()
    ? report.title
    : `Untitled ${typeLabel}`;
  const title = shortReportTitle(fullTitle);
  // "Committee Roster" titled "Committee Roster - Nov 7" needn't say its type twice.
  const showType = title.toLowerCase() !== typeLabel.toLowerCase();
  const size = formatFileSize(report.fileSize);
  const isImport = report.reportType === ReportType.VoterImport;
  const canOpenFile =
    report.status === "COMPLETED" && !isImport && Boolean(report.presignedUrl);
  const retryHref =
    report.status === "FAILED" ? reportFormHref(report.reportType) : null;

  const items: RowActionMenuItem[] = [];
  if (canOpenFile && report.fileType !== "XLSX") {
    items.push({
      key: "open",
      label: "Open in new tab",
      onSelect: () => {
        trackOpened(report, "view");
        window.open(report.presignedUrl!, "_blank", "noopener");
      },
    });
  }
  if (report.mine && report.status === "COMPLETED") {
    items.push({
      key: "rename",
      label: "Rename",
      onSelect: (trigger) => handlers.onRename(report, trigger),
    });
    if (canTogglePublic) {
      items.push({
        key: "visibility",
        label: report.public ? "Make private" : "Make public",
        onSelect: () => handlers.onTogglePublic(report),
      });
    }
  }
  if (
    report.mine &&
    report.status !== "PENDING" &&
    report.status !== "PROCESSING"
  ) {
    items.push({
      key: "delete",
      label: "Delete",
      onSelect: (trigger) => handlers.onDelete(report, trigger),
    });
  }

  return (
    <li className="flex items-center gap-3 border-b border-slate-100 px-4 py-1.5 last:border-b-0 hover:bg-slate-50 md:min-h-[2.5625rem]">
      <span className="grid w-4 shrink-0 place-items-center">
        <StatusGlyph status={report.status} />
      </span>
      <div className="min-w-0 flex-1 md:flex md:items-center md:gap-4">
        <div className="flex min-w-0 items-center gap-2 md:flex-1">
          <p className="truncate text-sm font-medium" title={fullTitle}>
            {title}
          </p>
          {report.public && <StatusBadge tone="neutral">Public</StatusBadge>}
          {report.author && (
            <span className="hidden truncate text-xs text-muted-foreground md:inline">
              by {report.author}
            </span>
          )}
        </div>
        {/* Fixed height so badge rows match plain ones; on phones the type goes last, where it can truncate. */}
        <div className="mt-0.5 flex h-5 min-w-0 items-center gap-x-2 text-xs text-muted-foreground md:mt-0 md:h-auto md:shrink-0 md:gap-x-4">
          <span
            className={cn(
              "order-last truncate md:order-none md:w-44",
              !showType && "hidden md:inline-block",
              // Phones have room for one of type and author; who made it matters more.
              report.author && "max-md:hidden",
            )}
          >
            {showType ? typeLabel : null}
          </span>
          <span className="flex shrink-0 items-center gap-2 md:w-32">
            {report.status === "COMPLETED" ? (
              isImport ? (
                report.importStats && (
                  <span
                    className="truncate tabular-nums"
                    title={`${report.importStats.recordsCreated.toLocaleString()} created, ${report.importStats.recordsUpdated.toLocaleString()} updated`}
                  >
                    {report.importStats.recordsProcessed.toLocaleString()}{" "}
                    records
                  </span>
                )
              ) : (
                <>
                  {report.fileType && (
                    <span className="rounded border px-1 font-mono text-[10px] leading-4">
                      {report.fileType}
                    </span>
                  )}
                  {size && <span className="tabular-nums">{size}</span>}
                </>
              )
            ) : report.status === "FAILED" ? (
              <StatusBadge tone="danger">Failed</StatusBadge>
            ) : (
              <StatusBadge tone="info">Generating…</StatusBadge>
            )}
          </span>
          {/* Local time zone: filled in after hydration, the column keeps its width meanwhile. */}
          <span className="shrink-0 tabular-nums md:w-24 md:text-right">
            {hasMounted ? formatRowDate(report.requestedAt, new Date()) : null}
          </span>
          {report.author && (
            <span className="order-last truncate md:hidden">
              by {report.author}
            </span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {canOpenFile ? (
          <Button
            variant="outline"
            size="sm"
            className="h-7 w-7 p-0 text-xs md:w-28 md:px-3"
            aria-label={`Download ${fullTitle}`}
            onClick={() => {
              trackOpened(report, "download");
              downloadFile(report.presignedUrl!, fullTitle, report.fileType);
            }}
          >
            <Download className="h-3.5 w-3.5 md:mr-1.5" aria-hidden />
            <span className="max-md:hidden">Download</span>
          </Button>
        ) : retryHref ? (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="h-7 w-7 p-0 text-xs md:w-28 md:px-3"
          >
            <Link
              href={retryHref}
              aria-label={`Try again: open the ${typeLabel} form`}
            >
              <RotateCw className="h-3.5 w-3.5 md:mr-1.5" aria-hidden />
              <span className="max-md:hidden">Try again</span>
            </Link>
          </Button>
        ) : (
          <span className="w-7 md:w-28" aria-hidden />
        )}
        {items.length > 0 ? (
          <RowActionMenu
            label={`More actions for ${fullTitle}`}
            items={items}
            className="h-7 w-7"
          />
        ) : (
          <span className="w-7" aria-hidden />
        )}
      </div>
    </li>
  );
}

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
 * The /reports page: one dense list of the user's reports and the public
 * ones, with running and failed jobs pinned on top. Polls while a job runs.
 */
export function ReportsHub({ initial }: { initial: ReportsHubData }) {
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
  const [renaming, setRenaming] = useState<HubReport | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleting, setDeleting] = useState<HubReport | null>(null);
  const [busy, setBusy] = useState(false);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  // The latest request wins, so a slow poll can't overwrite a newer filter.
  const requestSeq = useRef(0);

  const load = useCallback(
    async (
      next: { filter: ReportsHubFilter; page: number },
      silent = false,
    ) => {
      const seq = ++requestSeq.current;
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams({
          type: "hub",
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
      } catch (err) {
        if (seq !== requestSeq.current) return;
        console.error("Error loading reports:", err);
        // A failed background poll keeps the list it has.
        if (!silent) setError(true);
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [],
  );

  const current = useRef({ filter, page });
  current.current = { filter, page };
  const reload = useCallback(
    (silent = true) => load(current.current, silent),
    [load],
  );

  const navigate = (nextFilter: ReportsHubFilter, nextPage: number) => {
    setFilter(nextFilter);
    setPage(nextPage);
    // Keep the view in the URL for reload and back, without a server round trip.
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${hubUrl(nextFilter, nextPage)}`,
    );
    void load({ filter: nextFilter, page: nextPage });
    // Paging from the bottom of a long list: start the new page at its top.
    if (nextPage !== page && sectionRef.current) {
      if (sectionRef.current.getBoundingClientRect().top < 0) {
        sectionRef.current.scrollIntoView({ block: "start" });
      }
    }
  };

  // Poll the cheap jobs endpoint; reload the list only when a job started,
  // finished or failed (here or in another tab).
  const running = data.counts.running > 0;
  const signature = useRef("");
  signature.current = jobsSignature(data.runningIds, data.counts.failed);
  const checkJobs = useCallback(() => {
    if (document.visibilityState !== "visible") return;
    fetchJobsSignature()
      .then((latest) => {
        if (latest !== signature.current) void reload();
      })
      .catch((err) => console.error("Error checking report jobs:", err));
  }, [reload]);
  useEffect(() => {
    const id = setInterval(checkJobs, running ? POLL_RUNNING_MS : POLL_IDLE_MS);
    return () => clearInterval(id);
  }, [running, checkJobs]);

  // Coming back from a report form in another tab: show what changed.
  useEffect(() => {
    const onVisible = () => checkJobs();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [checkJobs]);

  const mutate = async (
    report: HubReport,
    init: RequestInit,
    messages: { success: string; failure: string },
  ): Promise<boolean> => {
    setBusy(true);
    try {
      const response = await fetch(`/api/reports/${report.id}`, init);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      toast({ title: messages.success, variant: "success" });
      // Close the dialog now; the list catches up when the reload lands.
      void reload();
      return true;
    } catch (err) {
      console.error(messages.failure, err);
      toast({
        title: messages.failure,
        description: "Try again in a moment.",
        variant: "destructive",
      });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const patch = (body: object): RequestInit => ({
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const handlers: RowHandlers = {
    onRename: (report, trigger) => {
      returnFocus.current = trigger;
      setRenameValue(report.title ?? "");
      setRenaming(report);
    },
    onDelete: (report, trigger) => {
      returnFocus.current = trigger;
      setDeleting(report);
    },
    onTogglePublic: (report) => {
      void mutate(report, patch({ public: !report.public }), {
        success: report.public
          ? "Report is now private"
          : "Report is now public",
        failure: "Couldn't change who can see the report",
      });
    },
  };

  const submitRename = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!renaming) return;
    const title = renameValue.trim();
    if (!title || title === renaming.title) {
      setRenaming(null);
      return;
    }
    const ok = await mutate(renaming, patch({ title }), {
      success: "Report renamed",
      failure: "Couldn't rename the report",
    });
    if (ok) setRenaming(null);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const ok = await mutate(
      deleting,
      { method: "DELETE" },
      { success: "Report deleted", failure: "Couldn't delete the report" },
    );
    if (ok) {
      // The row and its menu are gone; don't send focus to a detached node.
      returnFocus.current = null;
      setDeleting(null);
    }
  };

  const restoreFocus = (event: Event) => {
    if (returnFocus.current?.isConnected) {
      event.preventDefault();
      returnFocus.current.focus();
    }
    returnFocus.current = null;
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
        actions={<NewReportMenu />}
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
            of {data.reportCount} finished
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

      <Dialog
        open={renaming !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setRenaming(null);
        }}
      >
        <DialogContent onCloseAutoFocus={restoreFocus} className="sm:max-w-md">
          <form onSubmit={(e) => void submitRename(e)} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Rename report</DialogTitle>
              <DialogDescription>
                The new name shows in this list.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="report-rename">Name</Label>
              <Input
                id="report-rename"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                maxLength={200}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRenaming(null)}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !renameValue.trim()}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setDeleting(null);
        }}
      >
        <AlertDialogContent onCloseAutoFocus={restoreFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this report?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting
                ? `"${shortReportTitle(deleting.title?.trim() ? deleting.title : formatReportType(deleting.reportType))}" will be removed from your reports. This can't be undone.`
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                // Stay open until the delete lands, so a failure can be retried.
                event.preventDefault();
                void confirmDelete();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
