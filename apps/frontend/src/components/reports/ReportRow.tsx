"use client";

import Link from "next/link";
import { ReportType } from "@prisma/client";
import type { ScopeReportType } from "@voter-file-tool/shared-validators";
import { Download, Loader2, RotateCw, XCircle } from "lucide-react";
import { Button } from "~/components/ui/button";
import { StatusBadge } from "~/components/ui/status-badge";
import {
  RowActionMenu,
  type RowActionMenuItem,
} from "~/components/ui/row-action-menu";
import { useHasMounted } from "~/hooks/useHasMounted";
import { track } from "~/lib/analytics";
import { cn } from "~/lib/utils";
import type { HubReport } from "~/lib/reportsHub";
import { formatReportType } from "./reportUtils";
import { reportForm } from "./reportTypeLinks";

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

/** A report's name as the row shows it, without the date suffix. */
export function reportDisplayTitle(report: HubReport): string {
  return shortReportTitle(reportFullTitle(report));
}

function reportFullTitle(report: HubReport): string {
  return report.title?.trim()
    ? report.title
    : `Untitled ${formatReportType(report.reportType)}`;
}

export function formatRowDate(iso: string, now: Date): string {
  const date = new Date(iso);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

/**
 * The app route that signs the file's URL on each click, so a link on a page
 * left open never goes stale. `inline` opens it in the tab instead of saving.
 */
export function reportFileHref(id: string, inline = false): string {
  return `/api/reports/${id}/file${inline ? "?disposition=inline" : ""}`;
}

export function StatusGlyph({ status }: { status: HubReport["status"] }) {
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

export type RowHandlers = {
  onRename: (report: HubReport, trigger: HTMLButtonElement | null) => void;
  onDelete: (report: HubReport, trigger: HTMLButtonElement | null) => void;
  onTogglePublic: (report: HubReport) => void;
  /** Opens the drawer on a failed report's form. */
  onTryAgain: (type: ScopeReportType, trigger: HTMLButtonElement) => void;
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

/** The row's "⋯" menu: what the user may do with this report. */
function rowMenuItems(
  report: HubReport,
  {
    canOpenFile,
    canTogglePublic,
    handlers,
  }: { canOpenFile: boolean; canTogglePublic: boolean; handlers: RowHandlers },
): RowActionMenuItem[] {
  const items: RowActionMenuItem[] = [];
  if (canOpenFile && report.fileType !== "XLSX") {
    items.push({
      key: "open",
      label: "Open in new tab",
      onSelect: () => {
        trackOpened(report, "view");
        window.open(reportFileHref(report.id, true), "_blank", "noopener");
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
  return items;
}

export function ReportRow({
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
  const fullTitle = reportFullTitle(report);
  const title = shortReportTitle(fullTitle);
  // "Committee Roster" titled "Committee Roster - Nov 7" needn't say its type twice.
  const showType = title.toLowerCase() !== typeLabel.toLowerCase();
  const size = formatFileSize(report.fileSize);
  const isImport = report.reportType === ReportType.VoterImport;
  // The same rule as the file route's: a stored file, and not an import.
  const canOpenFile = report.hasFile && !isImport && report.fileType !== null;
  const retryForm =
    report.status === "FAILED" ? reportForm(report.reportType) : null;
  const retryLabel = `Try again: open the ${typeLabel} form`;
  const retryContent = (
    <>
      <RotateCw className="h-3.5 w-3.5 md:mr-1.5" aria-hidden />
      <span className="max-md:hidden">Try again</span>
    </>
  );

  const items = rowMenuItems(report, {
    canOpenFile,
    canTogglePublic,
    handlers,
  });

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
            asChild
            variant="outline"
            size="sm"
            className="h-7 w-7 p-0 text-xs md:w-28 md:px-3"
          >
            {/* The route answers `attachment`, so the tab stays on /reports. */}
            <a
              href={reportFileHref(report.id)}
              aria-label={`Download ${fullTitle}`}
              onClick={() => trackOpened(report, "download")}
            >
              <Download className="h-3.5 w-3.5 md:mr-1.5" aria-hidden />
              <span className="max-md:hidden">Download</span>
            </a>
          </Button>
        ) : retryForm?.kind === "drawer" ? (
          <Button
            variant="outline"
            size="sm"
            className="h-7 w-7 p-0 text-xs md:w-28 md:px-3"
            aria-label={retryLabel}
            onClick={(event) =>
              handlers.onTryAgain(retryForm.type, event.currentTarget)
            }
          >
            {retryContent}
          </Button>
        ) : retryForm ? (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="h-7 w-7 p-0 text-xs md:w-28 md:px-3"
          >
            <Link href={retryForm.href} aria-label={retryLabel}>
              {retryContent}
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
