"use client";

import React, { useState } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { toast } from "~/components/ui/use-toast";
import { useApiPatch } from "~/hooks/useApiMutation";
import type { HubReport } from "~/lib/reportsHub";
import { REPORT_TITLE_MAX_LENGTH } from "~/lib/validations/reports";

/**
 * Renames one of the user's reports. Stays open on failure so the user can
 * retry; `onDone` runs after a rename lands (the caller closes and reloads).
 */
export function RenameReportDialog({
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
  /** The row's "⋯" trigger: the menu item that opened the dialog is gone. */
  returnFocusTo: HTMLButtonElement | null;
}) {
  const [value, setValue] = useState("");
  const rename = useApiPatch<unknown, { title: string }>("/api/reports");
  const busy = rename.loading;

  // Fill the input as the dialog opens, during render, so the last report's
  // name never shows for a frame.
  const [filledFor, setFilledFor] = useState<HubReport | null>(null);
  if (open && report && filledFor !== report) {
    setFilledFor(report);
    setValue(report.title ?? "");
  }
  if (!open && filledFor) setFilledFor(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!report) return;
    const title = value.trim();
    if (!title || title === report.title) {
      onOpenChange(false);
      return;
    }
    try {
      await rename.mutate({ title }, `/api/reports/${report.id}`);
      toast({ title: "Report renamed", variant: "success" });
      onDone();
    } catch (err) {
      console.error("Couldn't rename the report", err);
      toast({
        title: "Couldn't rename the report",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        onCloseAutoFocus={(event) => {
          if (returnFocusTo?.isConnected) {
            event.preventDefault();
            returnFocusTo.focus();
          }
        }}
      >
        <form onSubmit={(e) => void submit(e)} className="space-y-4">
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
              value={value}
              onChange={(e) => setValue(e.target.value)}
              maxLength={REPORT_TITLE_MAX_LENGTH}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !value.trim()}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
