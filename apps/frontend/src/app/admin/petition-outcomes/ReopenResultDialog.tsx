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
import type { RecordedPetitionResult } from "~/lib/validations/committee";
import { beforeResultText } from "./petitionResultText";

interface ReopenResultDialogProps {
  result: RecordedPetitionResult;
  saving: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}

/** Shows where each candidate goes back to, and asks why. */
export function ReopenResultDialog({
  result,
  saving,
  onCancel,
  onConfirm,
}: ReopenResultDialogProps) {
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onCancel()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Reopen this result?</DialogTitle>
          <DialogDescription>
            Everyone goes back to where they were before it was recorded. You can then enter it
            again.
          </DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-1 pl-5 text-sm" aria-label="What changes back">
          {result.candidates.map((c) => (
            <li key={c.voterRecordId}>
              <strong>{c.name}</strong>: {beforeResultText(c.beforeResult)}
            </li>
          ))}
        </ul>
        <div className="grid gap-2">
          <Label htmlFor="reopenReason">Reason</Label>
          <Input
            id="reopenReason"
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button
            onClick={() => onConfirm(reason.trim())}
            disabled={saving || reason.trim() === ""}
          >
            {saving ? "Reopening…" : "Reopen result"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
