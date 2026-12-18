"use client";

import { useRef } from "react";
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
import { toast } from "~/components/ui/use-toast";
import { useApiDelete } from "~/hooks/useApiMutation";
import { useHasMounted } from "~/hooks/useHasMounted";
import type { HubReport } from "~/lib/reportsHub";
import { formatReportType } from "./reportUtils";
import { formatRowDate, shortReportTitle } from "./ReportRow";

/**
 * Asks before deleting one of the user's reports. Stays open on failure so
 * the user can retry; `onDone` runs after the delete lands (the caller
 * closes and reloads).
 */
export function DeleteReportDialog({
  report,
  open,
  onOpenChange,
  onDone,
  returnFocusTo,
}: {
  report: HubReport | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
  /** The row's "⋯" trigger, unless the row was just deleted. */
  returnFocusTo: HTMLButtonElement | null;
}) {
  const hasMounted = useHasMounted();
  const remove = useApiDelete("/api/reports");
  const busy = remove.loading;
  // The row and its menu are gone after a delete; don't focus a stale node.
  const deleted = useRef(false);

  const confirm = async () => {
    if (!report) return;
    try {
      await remove.mutate(undefined, `/api/reports/${report.id}`);
      toast({ title: "Report deleted", variant: "success" });
      deleted.current = true;
      onDone();
    } catch (err) {
      console.error("Couldn't delete the report", err);
      toast({
        title: "Couldn't delete the report",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    }
  };

  // Several rows can share a name, so say which one: its format and date.
  // The date is local time, so only after mount, as the row does.
  const name = report
    ? shortReportTitle(
        report.title?.trim()
          ? report.title
          : formatReportType(report.reportType),
      )
    : "";
  const details = report
    ? [
        report.fileType,
        hasMounted ? formatRowDate(report.requestedAt, new Date()) : null,
      ].filter(Boolean)
    : [];
  const which = details.length > 0 ? ` (${details.join(", ")})` : "";

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          if (!deleted.current && returnFocusTo?.isConnected) {
            event.preventDefault();
            returnFocusTo.focus();
          }
          deleted.current = false;
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this report?</AlertDialogTitle>
          <AlertDialogDescription>
            {report
              ? `"${name}"${which} will be removed from your reports. This can't be undone.`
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
              void confirm();
            }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
