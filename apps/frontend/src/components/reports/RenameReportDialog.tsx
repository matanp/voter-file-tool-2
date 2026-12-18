"use client";

import React, { useEffect, useState } from "react";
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
import type { HubReport } from "~/lib/reportsHub";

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
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open && report) setValue(report.title ?? "");
  }, [open, report]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!report) return;
    const title = value.trim();
    if (!title || title === report.title) {
      onOpenChange(false);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/reports/${report.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      toast({ title: "Report renamed", variant: "success" });
      onDone();
    } catch (err) {
      console.error("Couldn't rename the report", err);
      toast({
        title: "Couldn't rename the report",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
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
              maxLength={200}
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
