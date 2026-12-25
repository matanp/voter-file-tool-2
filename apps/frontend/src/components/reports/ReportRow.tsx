"use client";

import { useEffect, useRef, type MouseEvent } from "react";
import Link from "next/link";
import { ReportType } from "@prisma/client";
import type {
  ScopedReportData,
  ScopeReportType,
} from "@voter-file-tool/shared-validators";
import {
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Globe,
  Loader2,
  Lock,
  Pencil,
  RotateCw,
  SquarePen,
  Trash2,
  XCircle,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { StatusBadge } from "~/components/ui/status-badge";
import {
  RowActionMenu,
  type RowActionMenuItem,
} from "~/components/ui/row-action-menu";
import { useHasMounted } from "~/hooks/useHasMounted";
import { track } from "~/lib/analytics";
import { formatRecentInstant } from "~/lib/dateUtils";
import { cn } from "~/lib/utils";
import type { HubReport } from "~/lib/reportsHub";
import { RenameField } from "./RenameField";
import { formatReportType } from "./reportUtils";
import { reportForm } from "./reportTypeLinks";

/**
 * Drops the " - November 18, 2026" the report forms append to default
 * names; the row shows the date itself.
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

/**
 * The app route that signs the file's URL on each click, so a link on a page
 * left open never goes stale. `inline` opens it in the tab instead of saving.
 */
export function reportFileHref(id: string, inline = false): string {
  return `/api/reports/${id}/file${inline ? "?disposition=inline" : ""}`;
}

/** What the report is, in the slot before its name. */
function RowGlyph({
  report,
  renaming,
}: {
  report: HubReport;
  renaming: boolean;
}) {
  if (renaming) return <Pencil className="h-4 w-4" aria-hidden />;
  if (report.status === "FAILED") {
    return <XCircle className="h-4 w-4 text-danger-solid" aria-hidden />;
  }
  if (report.status !== "COMPLETED") {
    return (
      <Loader2 className="h-4 w-4 animate-spin text-info-solid" aria-hidden />
    );
  }
  const Icon = report.fileType === "XLSX" ? FileSpreadsheet : FileText;
  return (
    <>
      <Icon
        className={cn(
          "h-4 w-4",
          // Not red for PDF: most rows would look failed.
          report.fileType === "PDF"
            ? "text-blue-600"
            : report.fileType === "XLSX"
              ? "text-emerald-600"
              : "text-muted-foreground",
        )}
        aria-hidden
      />
      {report.fileType && <span className="sr-only">{report.fileType}</span>}
    </>
  );
}

/** Why a lost report failed and what to do. An import may have saved some rows. */
function lostReportMessage(type: ReportType): string {
  return type === ReportType.VoterImport
    ? "This import didn't finish, and part of the file may already be saved. Please import the file again."
    : "This report didn't finish. Please try again.";
}

export type RowHandlers = {
  /** Turns the row's title into an input holding `value`. */
  onRenameStart: (report: HubReport, value: string) => void;
  onRenameChange: (value: string) => void;
  /** Gets a name that differs from the one the row shows. */
  onRenameSave: (report: HubReport, title: string) => void;
  onRenameCancel: () => void;
  onDelete: (report: HubReport, trigger: HTMLButtonElement | null) => void;
  onTogglePublic: (report: HubReport) => void;
  /** Runs a failed report again with its saved options. */
  onRerun: (
    report: HubReport,
    options: ScopedReportData,
    trigger: HTMLButtonElement,
  ) => void;
  /** Opens the drawer on a failed report's form, filled in if there are options. */
  onOpenForm: (
    type: ScopeReportType,
    trigger: HTMLButtonElement,
    options: ScopedReportData | null,
  ) => void;
  /** The user opened or downloaded the file. */
  onOpened: (report: HubReport) => void;
};

function reportOpened(
  report: HubReport,
  via: "download" | "view",
  handlers: RowHandlers,
) {
  handlers.onOpened(report);
  track("report_downloaded", {
    report_type: report.reportType,
    // Lowercase, as report_requested's format is.
    format: (report.fileType ?? "unknown").toLowerCase(),
    via,
    ms_since_request: Date.now() - new Date(report.requestedAt).getTime(),
  });
}

/** The name a rename starts from: what the row shows, or empty if untitled. */
function renameStartValue(report: HubReport): string {
  return report.title?.trim() ? shortReportTitle(report.title) : "";
}

function canRename(report: HubReport): boolean {
  return report.mine && report.status === "COMPLETED";
}

/** The row's "⋯" menu: what the user may do with this report. */
function rowMenuItems(
  report: HubReport,
  {
    opensInTab,
    canTogglePublic,
    handlers,
  }: { opensInTab: boolean; canTogglePublic: boolean; handlers: RowHandlers },
): RowActionMenuItem[] {
  const items: RowActionMenuItem[] = [];
  // For other files, Download is the row's button.
  if (opensInTab) {
    items.push({
      key: "download",
      label: "Download",
      icon: Download,
      href: reportFileHref(report.id),
      onSelect: () => reportOpened(report, "download", handlers),
    });
  }
  if (canRename(report)) {
    items.push({
      key: "rename",
      label: "Rename",
      icon: Pencil,
      movesFocus: true,
      onSelect: () => handlers.onRenameStart(report, renameStartValue(report)),
    });
    if (canTogglePublic) {
      items.push({
        key: "visibility",
        label: report.public ? "Make private" : "Make public",
        icon: report.public ? Lock : Globe,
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
      icon: Trash2,
      destructive: true,
      onSelect: (trigger) => handlers.onDelete(report, trigger),
    });
  }
  return items;
}

const ROW_BUTTON = "h-7 w-7 p-0 text-xs md:w-28 md:px-3";

/** The same rule as the file route's: a stored file, and not an import. */
export function hasOpenableFile(report: HubReport): boolean {
  return (
    report.hasFile &&
    report.reportType !== ReportType.VoterImport &&
    report.fileType !== null
  );
}

export function ReportRow({
  report,
  justFinished,
  rerunning,
  canTogglePublic,
  renameValue,
  takeRenameFocus,
  handlers,
}: {
  report: HubReport;
  /** Finished while the user was on the page, and not opened yet. */
  justFinished: boolean;
  /** Try again was clicked, and the list doesn't show the new run yet. */
  rerunning: boolean;
  canTogglePublic: boolean;
  /** The rename input's text, or null while this row isn't being renamed. */
  renameValue: string | null;
  /** See `RenameField`'s `takeFocus`. */
  takeRenameFocus: () => boolean;
  handlers: RowHandlers;
}) {
  const hasMounted = useHasMounted();
  const row = useRef<HTMLLIElement>(null);
  const renaming = renameValue !== null;
  // Save and Cancel put focus back on "⋯", which renders again after them.
  const focusMenu = useRef(false);
  useEffect(() => {
    if (renaming || !focusMenu.current) return;
    focusMenu.current = false;
    row.current?.querySelector<HTMLElement>("[data-menu]")?.focus();
  }, [renaming]);

  const typeLabel = formatReportType(report.reportType);
  const fullTitle = reportFullTitle(report);
  const title = shortReportTitle(fullTitle);
  // Every processed row either creates a voter or belongs to one we already had.
  const noVotersUpdated =
    report.importStats !== null &&
    report.importStats.recordsUpdated === 0 &&
    report.importStats.recordsProcessed > report.importStats.recordsCreated;
  const canOpenFile = hasOpenableFile(report);
  const opensInTab = canOpenFile && report.fileType === "PDF";
  // A middle click opens the file too, but fires no `click`.
  const onAuxClick = (event: MouseEvent) => {
    if (event.button === 1) handlers.onOpened(report);
  };
  // The route answers `attachment` for a download, so the tab stays on /reports.
  const fileLink = opensInTab
    ? {
        href: reportFileHref(report.id, true),
        target: "_blank",
        rel: "noopener",
        onClick: () => reportOpened(report, "view", handlers),
        onAuxClick,
      }
    : {
        href: reportFileHref(report.id),
        onClick: () => reportOpened(report, "download", handlers),
        onAuxClick,
      };
  const FileIcon = opensInTab ? ExternalLink : Download;
  const fileAction = opensInTab ? "Open" : "Download";
  const savedOptions = report.status === "FAILED" ? report.options : null;
  const emptyForm =
    report.status === "FAILED" && !savedOptions
      ? reportForm(report.reportType)
      : null;
  const openFormLabel = `Open form: ${typeLabel}`;
  const openFormContent = (
    <>
      <SquarePen className="h-3.5 w-3.5 md:mr-1.5" aria-hidden />
      <span className="max-md:hidden">Open form</span>
    </>
  );

  const statusBadge =
    report.status === "FAILED" ? (
      <StatusBadge tone="danger">Failed</StatusBadge>
    ) : report.status !== "COMPLETED" ? (
      <StatusBadge tone="info">Generating…</StatusBadge>
    ) : justFinished && canOpenFile ? (
      // Opening the file clears it, so a report without one never gets it.
      <StatusBadge tone="success">Ready</StatusBadge>
    ) : null;

  const items = rowMenuItems(report, { opensInTab, canTogglePublic, handlers });

  return (
    <li
      ref={row}
      // The minimum heights are the three-, two- and one-line rows' own, so a row
      // keeps its height while the rename input replaces its lines.
      className={cn(
        "group flex min-h-[4.6875rem] items-center gap-3 border-b border-slate-100 px-4 py-1.5 last:border-b-0 hover:bg-slate-50 has-[[data-menu][data-state=open]]:bg-slate-100 md:min-h-[3.5625rem] lg:min-h-[2.5625rem]",
        renaming && "bg-slate-100 hover:bg-slate-100",
      )}
    >
      <span className="grid w-4 shrink-0 place-items-center">
        <RowGlyph report={report} renaming={renaming} />
      </span>
      {renaming ? (
        <RenameField
          fullTitle={fullTitle}
          value={renameValue}
          takeFocus={takeRenameFocus}
          onChange={handlers.onRenameChange}
          onCancel={() => {
            focusMenu.current = true;
            handlers.onRenameCancel();
          }}
          onSave={(next) => {
            focusMenu.current = true;
            // An unchanged name keeps the stored title, with its hidden date.
            if (next === renameStartValue(report).trim()) {
              handlers.onRenameCancel();
            } else {
              handlers.onRenameSave(report, next);
            }
          }}
        />
      ) : (
        <>
          <div className="min-w-0 flex-1">
            <div className="md:flex md:items-center md:gap-4">
              <div className="min-w-0 md:flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  {canOpenFile ? (
                    <a
                      {...fileLink}
                      title={fullTitle}
                      className="truncate text-sm font-medium underline-offset-2 hover:underline"
                    >
                      {title}
                    </a>
                  ) : (
                    <p
                      className="truncate text-sm font-medium"
                      title={fullTitle}
                    >
                      {title}
                    </p>
                  )}
                  {report.public && (
                    <StatusBadge tone="neutral">Public</StatusBadge>
                  )}
                  {report.author && (
                    <span className="hidden truncate text-xs text-muted-foreground md:inline">
                      by {report.author}
                    </span>
                  )}
                  {savedOptions && (
                    // Beside the title, so the columns after it stay in line
                    // with other rows'.
                    <button
                      type="button"
                      aria-label={`Edit options: ${fullTitle}`}
                      disabled={rerunning}
                      onClick={(event) =>
                        handlers.onOpenForm(
                          savedOptions.type,
                          event.currentTarget,
                          savedOptions,
                        )
                      }
                      className="shrink-0 rounded py-1 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-50"
                    >
                      Edit options
                    </button>
                  )}
                  {canRename(report) && (
                    // A shortcut for the mouse; keyboard and touch have the menu. Only where
                    // there is hover, or a tablet could tap it while it's invisible.
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-hidden
                      title="Rename"
                      onClick={() =>
                        handlers.onRenameStart(report, renameStartValue(report))
                      }
                      className="hidden shrink-0 rounded p-1 text-muted-foreground opacity-0 hover:bg-slate-200 hover:text-foreground group-hover:opacity-100 [@media(hover:hover)]:md:block"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {/* Phones have room for one of type and author; who made it matters more. */}
                <p className="mt-0.5 truncate text-xs leading-5 text-muted-foreground md:hidden">
                  {report.author ? `by ${report.author}` : typeLabel}
                </p>
                <p className="mt-0.5 hidden truncate text-xs leading-5 text-muted-foreground md:block lg:hidden">
                  {typeLabel}
                </p>
              </div>
              {/* On narrow phones the date wraps below a wide badge. The type column lines up because everything after it has a fixed width. */}
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs leading-5 text-muted-foreground md:shrink-0 md:flex-nowrap lg:gap-x-4">
                {/* As wide as "Generating…", so nothing moves when the badge changes. Narrower phones can't spare the space. */}
                {statusBadge && (
                  <span
                    className={cn(
                      "shrink-0 md:w-[5.75rem]",
                      // "Failed" leaves the space to the date on phones.
                      report.status !== "FAILED" && "min-[390px]:w-[5.75rem]",
                    )}
                  >
                    {statusBadge}
                  </span>
                )}
                {report.status === "COMPLETED" && report.importStats && (
                  <>
                    <span
                      className={cn(
                        "shrink-0 tabular-nums",
                        // Phones have room for one of the count and the badge.
                        noVotersUpdated && "max-md:hidden",
                      )}
                      title={`${report.importStats.recordsCreated.toLocaleString()} created, ${report.importStats.recordsUpdated.toLocaleString()} updated`}
                    >
                      {report.importStats.recordsProcessed.toLocaleString()}{" "}
                      records
                    </span>
                    {noVotersUpdated && (
                      <StatusBadge
                        tone="warning"
                        title="The file has voters who were already saved, and none of them were updated. Check the import's year and entry number."
                      >
                        No voters updated
                      </StatusBadge>
                    )}
                  </>
                )}
                <span className="hidden w-44 shrink-0 truncate lg:block">
                  {typeLabel}
                </span>
                {/* "Today" depends on the clock: filled in after hydration, its space is kept meanwhile, so nothing moves or wraps when it appears. */}
                <span className="min-h-5 min-w-[7.375rem] shrink-0 whitespace-nowrap tabular-nums md:w-36 md:text-right">
                  {hasMounted
                    ? formatRecentInstant(report.requestedAt, new Date())
                    : null}
                </span>
              </div>
            </div>
            {(report.lost || report.refusal) && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {report.refusal ?? lostReportMessage(report.reportType)}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {canOpenFile ? (
              <Button
                asChild
                variant="outline"
                size="sm"
                className={ROW_BUTTON}
              >
                <a {...fileLink} aria-label={`${fileAction} ${fullTitle}`}>
                  <FileIcon className="h-3.5 w-3.5 md:mr-1.5" aria-hidden />
                  <span className="max-md:hidden">{fileAction}</span>
                </a>
              </Button>
            ) : savedOptions ? (
              <Button
                variant="outline"
                size="sm"
                className={cn(ROW_BUTTON, rerunning && "opacity-50")}
                aria-label={`Try again: ${fullTitle}`}
                // Not `disabled`, which would drop the keyboard's focus.
                aria-disabled={rerunning}
                onClick={(event) => {
                  if (rerunning) return;
                  handlers.onRerun(report, savedOptions, event.currentTarget);
                }}
              >
                <RotateCw
                  className={cn(
                    "h-3.5 w-3.5 md:mr-1.5",
                    rerunning && "animate-spin",
                  )}
                  aria-hidden
                />
                <span className="max-md:hidden">Try again</span>
              </Button>
            ) : emptyForm?.kind === "drawer" ? (
              <Button
                variant="outline"
                size="sm"
                className={ROW_BUTTON}
                aria-label={openFormLabel}
                onClick={(event) =>
                  handlers.onOpenForm(emptyForm.type, event.currentTarget, null)
                }
              >
                {openFormContent}
              </Button>
            ) : emptyForm ? (
              <Button
                asChild
                variant="outline"
                size="sm"
                className={ROW_BUTTON}
              >
                <Link href={emptyForm.href} aria-label={openFormLabel}>
                  {openFormContent}
                </Link>
              </Button>
            ) : (
              <span className="hidden w-28 md:block" aria-hidden />
            )}
            {items.length > 0 ? (
              <RowActionMenu
                label={`More actions for ${fullTitle}`}
                items={items}
                className="h-7 w-7"
                data-menu=""
              />
            ) : (
              // Keeps the button in line with other rows'. Without one, phones
              // need the space for the badge and date.
              <span
                className={cn(
                  "w-7",
                  !canOpenFile &&
                    !savedOptions &&
                    !emptyForm &&
                    "max-md:hidden",
                )}
                aria-hidden
              />
            )}
          </div>
        </>
      )}
    </li>
  );
}
