"use client";
/**
 * The report status button in the top bar, and the list it opens. It follows
 * all of the user's report jobs, whichever page they started on, says when one
 * is ready or has failed, and records how each one ended.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import { SCOPE_REPORT_REGISTRY } from "@voter-file-tool/shared-validators";
import {
  CheckCircle2,
  CircleHelp,
  FileText,
  Loader2,
  XCircle,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { ProgressLink } from "~/components/ui/route-progress";
import {
  API_MUTATION_EVENT,
  type ApiMutationDetail,
} from "~/hooks/useApiMutation";
import { GENERATE_REPORT_ENDPOINT } from "~/hooks/useGenerateReport";
import {
  POLL_IDLE_MS,
  POLL_RUNNING_MS,
  useReportJobsOnReturn,
  useReportJobsTimer,
} from "~/hooks/useReportJobsPoll";
import { track, trackReportStatus } from "~/lib/analytics";
import { isNoAnswer } from "~/lib/apiError";
import type { RecentReport } from "~/lib/recentReports";
import {
  checkReportJobs,
  onReportJobsStatus,
  recheckAfterFailedStart,
  recheckReportJobs,
} from "~/lib/reportJobsCheck";
import { cn } from "~/lib/utils";
import { markReportOpened, useOpenedReports } from "./openedReports";
import { reportDrawerHref } from "./reportDrawerUrl";
import { reportForm } from "./reportTypeLinks";
import {
  formatReportType,
  hasOpenableFile,
  lostReportMessage,
  reportFileHref,
  shortReportTitle,
} from "./reportUtils";
import { rerunFailureMessage, useRerunReport } from "./rerunReport";
import {
  keepUnstartedReports,
  useUnstartedReports,
  type UnstartedReport,
} from "./unstartedReports";
import { newestFinish, runKey, useSeenReports } from "./useSeenReports";

/** Seen reports only fill the list up to this many rows. */
const LIST_LENGTH = 5;

const REPORTS_PATH = "/reports";

function reportName(report: RecentReport): string {
  return report.title?.trim()
    ? shortReportTitle(report.title)
    : formatReportType(report.reportType);
}

function unstartedName({ type }: Pick<UnstartedReport, "type">): string {
  return formatReportType(SCOPE_REPORT_REGISTRY[type].prismaReportType);
}

function unstartedAnnouncement(report: UnstartedReport): string {
  return report.failure === "noAnswer"
    ? `No answer from the server about ${unstartedName(report)}.`
    : `${unstartedName(report)} didn't start.`;
}

const isRunning = (report: RecentReport) => report.finishedAt === null;
const isFailed = (report: RecentReport) => report.status === "FAILED";

/**
 * The reports that started, finished or failed since the last answer. An older
 * one that moves up into the list, because another was deleted, isn't news.
 */
function newsSince(
  before: readonly RecentReport[],
  now: readonly RecentReport[],
): RecentReport[] {
  const known = new Set(before.map(runKey));
  const wasRunning = new Set(before.filter(isRunning).map((r) => r.id));
  const newest = newestFinish(before);
  return now.filter(
    (report) =>
      !known.has(runKey(report)) &&
      (report.finishedAt === null ||
        report.finishedAt > newest ||
        wasRunning.has(report.id)),
  );
}

function announcement(report: RecentReport): string {
  if (isRunning(report)) return `Generating ${reportName(report)}.`;
  return isFailed(report)
    ? `${reportName(report)} failed.`
    : `${reportName(report)} is ready.`;
}

function recordEnds(recent: readonly RecentReport[]): void {
  for (const { id, status, requestedAt, finishedAt } of recent) {
    if (finishedAt && (status === "COMPLETED" || status === "FAILED")) {
      trackReportStatus(
        id,
        status,
        Date.parse(finishedAt) - Date.parse(requestedAt),
      );
    }
  }
}

/**
 * The user's recent reports, or null until the first answer, and what to say
 * aloud about the latest change.
 */
function useRecentReports(onReportsPage: boolean) {
  const [recent, setRecent] = useState<readonly RecentReport[] | null>(null);
  // Numbered, so the same words twice are still a change to the live region.
  const [said, setSaid] = useState({ turn: 0, text: "" });
  const say = useCallback(
    (text: string) => setSaid(({ turn }) => ({ turn: turn + 1, text })),
    [],
  );
  // A job was just started or changed, and no answer has included it yet.
  const [outdated, setOutdated] = useState(false);
  const last = useRef<readonly RecentReport[] | null>(null);

  useEffect(() => {
    const stop = onReportJobsStatus((status) => {
      recordEnds(status.recent);
      const news = last.current ? newsSince(last.current, status.recent) : [];
      if (news.length > 0) say(news.map(announcement).join(" "));
      last.current = status.recent;
      setRecent(status.recent);
      setOutdated(false);
      // The row of a report that was saved as failed takes over from its
      // request. The others stay: one with no answer can't be told apart from
      // other reports of its type, and a refused one has no row.
      const failedNow = new Set(news.filter(isFailed).map((r) => r.reportType));
      keepUnstartedReports(
        ({ type, failure }) =>
          failure !== "error" ||
          !failedNow.has(SCOPE_REPORT_REGISTRY[type].prismaReportType),
      );
    });
    void checkReportJobs();
    return stop;
  }, [say]);

  useEffect(() => {
    const onMutation = (event: Event) => {
      const { url } = (event as CustomEvent<ApiMutationDetail>).detail ?? {};
      if (
        !url?.startsWith(GENERATE_REPORT_ENDPOINT) &&
        !url?.startsWith("/api/reports")
      ) {
        return;
      }
      setOutdated(true);
      void recheckReportJobs();
    };
    window.addEventListener(API_MUTATION_EVENT, onMutation);
    return () => window.removeEventListener(API_MUTATION_EVENT, onMutation);
  }, []);

  // The Reports page keeps checking by itself (`useReportJobsPoll`), and its
  // answers come here too.
  useReportJobsTimer(
    onReportsPage
      ? null
      : recent?.some(isRunning)
        ? POLL_RUNNING_MS
        : recent === null || outdated
          ? POLL_IDLE_MS
          : null,
  );
  useReportJobsOnReturn(!onReportsPage);

  return { recent, said, say };
}

/** Rendered for a signed-in user; key it by the user. */
export function ReportStatusMenu({ userId }: { userId: string }) {
  const onReportsPage = usePathname() === REPORTS_PATH;
  const { recent, said, say } = useRecentReports(onReportsPage);
  const { isSeen, markSeen } = useSeenReports(userId, recent);
  const opened = useOpenedReports();
  const unstarted = useUnstartedReports();
  const [open, setOpen] = useState(false);
  const reports = recent ?? [];

  // Kept in this browser, so an opened report isn't new after a reload.
  useEffect(() => {
    if (!recent) return;
    markSeen(onReportsPage ? recent : recent.filter((r) => opened.has(r.id)));
  }, [recent, opened, onReportsPage, markSeen]);

  const announced = useRef(unstarted.at(-1)?.key ?? -1);
  useEffect(() => {
    const added = unstarted.filter((r) => r.key > announced.current);
    const last = added.at(-1);
    if (!last) return;
    announced.current = last.key;
    say(added.map(unstartedAnnouncement).join(" "));
  }, [unstarted, say]);

  const isNew = (report: RecentReport) =>
    !isRunning(report) &&
    !onReportsPage &&
    !opened.has(report.id) &&
    !isSeen(report);
  const fresh = reports.filter(isNew);
  const unsure = unstarted.filter((r) => r.failure === "noAnswer").length;
  const failed = fresh.filter(isFailed).length + unstarted.length - unsure;
  const ready = fresh.length - fresh.filter(isFailed).length;
  const running = reports.filter(isRunning).length;
  const listed = reports.filter(
    (report, i) => i < LIST_LENGTH || isRunning(report) || isNew(report),
  );

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      // The checks may have failed, or stopped, since the last answer.
      void checkReportJobs();
      return;
    }
    // The list has shown these, and they have no file to open.
    markSeen(reports.filter((r) => !isRunning(r) && !hasOpenableFile(r)));
    keepUnstartedReports((r) => !unstarted.includes(r));
  };

  const counts = [
    failed > 0 && `${failed} failed`,
    unsure > 0 && `${unsure} to check`,
    ready > 0 && `${ready} ready`,
  ].filter(Boolean);
  const label = [running > 0 && `${running} generating`, ...counts]
    .filter(Boolean)
    .join(", ");

  return (
    <>
      {/* `aria-live`, not only a role: an open drawer hides the rest of the
          page from screen readers, except for elements with this attribute. */}
      <span role="status" aria-live="polite" className="sr-only">
        <span key={said.turn}>{said.text}</span>
      </span>
      {(listed.length > 0 || unstarted.length > 0) && (
        <Popover open={open} onOpenChange={onOpenChange}>
          <PopoverTrigger
            aria-label={`Recent reports${label ? `: ${label}` : ""}`}
            className="group grid h-11 min-w-11 place-items-center focus-visible:outline-none"
          >
            <span
              className={cn(
                "flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 text-xs font-semibold tabular-nums transition-colors group-hover:bg-slate-100 group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2",
                failed > 0
                  ? "border-danger-solid/30 bg-danger-bg text-danger-fg"
                  : unsure > 0
                    ? "border-warning-solid/30 bg-warning-bg text-warning-fg"
                    : ready > 0 &&
                      "border-success-solid/30 bg-success-bg text-success-fg",
              )}
            >
              {running > 0 ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <FileText className="h-4 w-4" aria-hidden />
              )}
              {counts.length > 0 ? (
                <span>
                  {counts[0]}
                  {/* Room for one only on the narrowest phones, and beside the
                      full nav on a tablet. */}
                  {counts.length > 1 && (
                    <span className="max-[359px]:hidden md:max-lg:hidden">
                      , {counts[1]}
                    </span>
                  )}
                  {counts.length > 2 && (
                    <span className="max-lg:hidden">, {counts[2]}</span>
                  )}
                </span>
              ) : (
                running > 0 && <span className="max-lg:hidden">Generating</span>
              )}
            </span>
          </PopoverTrigger>
          <ReportStatusList
            reports={listed}
            unstarted={unstarted}
            isNew={isNew}
            onLeave={() => onOpenChange(false)}
          />
        </Popover>
      )}
    </>
  );
}

function ReportStatusList({
  reports,
  unstarted,
  isNew,
  onLeave,
}: {
  reports: readonly RecentReport[];
  unstarted: readonly UnstartedReport[];
  isNew: (report: RecentReport) => boolean;
  /** A link to another page was followed. */
  onLeave: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const focusHeading = useCallback(() => heading.current?.focus(), []);
  return (
    <PopoverContent
      align="end"
      collisionPadding={8}
      aria-label="Recent reports"
      className="w-80 max-w-[calc(100vw-1rem)] p-0"
    >
      <h2
        ref={heading}
        tabIndex={-1}
        className="border-b px-3 py-2 text-xs font-semibold outline-none"
      >
        Recent reports
      </h2>
      <ul className="max-h-[min(24rem,60vh)] overflow-y-auto">
        {unstarted.map(({ key, type, message, failure }) => (
          <li key={key} className="border-b px-3 py-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              {failure === "noAnswer" ? (
                <CircleHelp
                  className="h-4 w-4 shrink-0 text-warning-solid"
                  aria-hidden
                />
              ) : (
                <XCircle
                  className="h-4 w-4 shrink-0 text-danger-solid"
                  aria-hidden
                />
              )}
              <span className="min-w-0 flex-1 truncate">
                {unstartedName({ type })}
                {failure !== "noAnswer" && (
                  <span className="sr-only"> didn&apos;t start</span>
                )}
              </span>
              <Button asChild variant="outline" size="sm" className={ACTION}>
                <ProgressLink href={reportDrawerHref(type)} onClick={onLeave}>
                  Open form
                </ProgressLink>
              </Button>
            </div>
            <p className={REASON}>
              {failure === "noAnswer"
                ? "No answer from the server. Check here before you try again."
                : message}
            </p>
          </li>
        ))}
        {reports.map((report) => (
          <StatusRow
            key={report.id}
            report={report}
            isNew={isNew(report)}
            onLeave={onLeave}
            onFocusLost={focusHeading}
          />
        ))}
      </ul>
      <ProgressLink
        href={REPORTS_PATH}
        className="block px-3 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        onClick={onLeave}
      >
        All reports
      </ProgressLink>
    </PopoverContent>
  );
}

const ACTION = "h-7 shrink-0 px-2.5 text-xs";
const REASON = "mt-1 pl-6 text-xs text-muted-foreground";

function StatusRow({
  report,
  isNew,
  onLeave,
  onFocusLost,
}: {
  report: RecentReport;
  isNew: boolean;
  onLeave: () => void;
  /** Try again went away while it had the keyboard's focus. */
  onFocusLost: () => void;
}) {
  const requestRerun = useRerunReport();
  // The failed run that's being rerun, so a new run that fails isn't.
  const [rerunOf, setRerunOf] = useState<string | null>(null);
  const [rerunError, setRerunError] = useState<{
    text: string;
    /** The run it's about, or null to show it for any run. */
    run: string | null;
  } | null>(null);
  const rerunning = rerunOf === runKey(report);
  const running = isRunning(report);
  const failed = isFailed(report);
  useEffect(() => {
    if (running) setRerunError(null);
  }, [running]);

  const name = reportName(report);
  const { rerun } = report;
  const canRerun = failed && rerun !== null && !hasOpenableFile(report);
  const couldRerun = useRef(canRerun);
  useLayoutEffect(() => {
    // Removing the focused element leaves the focus on the page's body.
    if (
      couldRerun.current &&
      !canRerun &&
      document.activeElement === document.body
    ) {
      onFocusLost();
    }
    couldRerun.current = canRerun;
  }, [canRerun, onFocusLost]);

  const rerunReport = async () => {
    if (!rerun || rerunning) return;
    const run = runKey(report);
    setRerunOf(run);
    setRerunError(null);
    try {
      await requestRerun(report.id, rerun);
    } catch (err) {
      console.error("Couldn't run the report again", err);
      // A refused start saves a new failure time, which must not hide this. With
      // no answer, a new run means it did start, and has its own reason.
      setRerunError({
        text: isNoAnswer(err)
          ? rerunFailureMessage(err)
          : `Couldn't run it again. ${rerunFailureMessage(err)}`,
        run: isNoAnswer(err) ? run : null,
      });
      setRerunOf(null);
      // It may have started anyway, or in another tab.
      recheckAfterFailedStart(err);
    }
  };

  const Icon = running ? Loader2 : failed ? XCircle : CheckCircle2;
  const shownError =
    rerunError && (rerunError.run === null || rerunError.run === runKey(report))
      ? rerunError.text
      : null;
  const reason =
    shownError ??
    report.refusal ??
    (report.lost ? lostReportMessage(report.reportType) : null);

  return (
    <li className="border-b px-3 py-2">
      <div className="flex min-h-7 items-center gap-2 text-sm">
        <Icon
          className={cn(
            "h-4 w-4 shrink-0",
            running
              ? "animate-spin text-info-solid"
              : failed
                ? "text-danger-solid"
                : "text-success-solid",
          )}
          aria-hidden
        />
        <span
          className={cn("min-w-0 flex-1 truncate", isNew && "font-semibold")}
          title={name}
        >
          {name}
          <span className="sr-only">
            {running ? ", generating" : failed ? ", failed" : ", ready"}
          </span>
        </span>
        {hasOpenableFile(report) ? (
          <OpenFile report={report} name={name} />
        ) : canRerun ? (
          <Button
            variant="outline"
            size="sm"
            className={cn(ACTION, rerunning && "opacity-50")}
            aria-label={`Try again: ${name}`}
            // Not `disabled`, which would drop the keyboard's focus.
            aria-disabled={rerunning}
            onClick={() => void rerunReport()}
          >
            Try again
          </Button>
        ) : (
          failed && <OpenForm report={report} name={name} onLeave={onLeave} />
        )}
      </div>
      {failed && reason && (
        <p role={shownError ? "alert" : undefined} className={REASON}>
          {reason}
        </p>
      )}
    </li>
  );
}

/** "Open" for a PDF, "Download" for a spreadsheet. */
function OpenFile({ report, name }: { report: RecentReport; name: string }) {
  const inline = report.fileType === "PDF";
  const action = inline ? "Open" : "Download";
  return (
    <Button asChild variant="outline" size="sm" className={ACTION}>
      <a
        href={reportFileHref(report.id, inline)}
        aria-label={`${action} ${name}`}
        {...(inline ? { target: "_blank", rel: "noopener" } : {})}
        onClick={() => {
          track("report_downloaded", {
            report_type: report.reportType,
            format: (report.fileType ?? "unknown").toLowerCase(),
            via: inline ? "view" : "download",
            ms_since_request: Date.now() - Date.parse(report.requestedAt),
          });
          markReportOpened(report.id);
        }}
        // A middle click opens the file too, but fires no `click`.
        onAuxClick={(event) => {
          if (event.button === 1) markReportOpened(report.id);
        }}
      >
        {action}
      </a>
    </Button>
  );
}

/** For a failed report that can't be rerun as it was. */
function OpenForm({
  report,
  name,
  onLeave,
}: {
  report: RecentReport;
  name: string;
  onLeave: () => void;
}) {
  const form = reportForm(report.reportType);
  if (!form) return null;
  return (
    <Button asChild variant="outline" size="sm" className={ACTION}>
      <ProgressLink
        href={form.kind === "drawer" ? reportDrawerHref(form.type) : form.href}
        aria-label={`Open form: ${name}`}
        onClick={onLeave}
      >
        Open form
      </ProgressLink>
    </Button>
  );
}
