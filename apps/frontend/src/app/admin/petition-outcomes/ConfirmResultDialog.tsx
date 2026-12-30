"use client";

import React, { useState } from "react";
import {
  type CalendarDate,
  formatCalendarDate,
} from "@voter-file-tool/shared-validators";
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
import { PETITION_OUTCOME_LABELS } from "~/lib/committees/petitionResult";
import { getIneligibilityMessages } from "~/lib/eligibilityMessages";
import type { PetitionResultPreview } from "~/lib/validations/committee";
import { effectText, tiedSeatsText, unmarkedSeatsText } from "./petitionResultText";

interface ConfirmResultDialogProps {
  committeeName: string;
  primaryDate: CalendarDate;
  preview: PetitionResultPreview;
  saving: boolean;
  onCancel: () => void;
  /** Override reasons by Voter ID. */
  onConfirm: (reasons: Record<string, string>) => void;
}

/** Who won, by name, and what recording it does to each person. */
export function ConfirmResultDialog({
  committeeName,
  primaryDate,
  preview,
  saving,
  onCancel,
  onConfirm,
}: ConfirmResultDialogProps) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const blocked = preview.candidates.some((c) => c.blocked.length > 0);
  const reasonMissing = preview.candidates.some(
    (c) => c.overridable.length > 0 && !reasons[c.voterRecordId]?.trim(),
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onCancel()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Confirm petition result</DialogTitle>
          <DialogDescription>
            {committeeName}, primary of {formatCalendarDate(primaryDate, "medium")}
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-3 text-sm" aria-label="Candidates">
          {preview.candidates.map((c) => {
            const problems = [...c.blocked, ...c.overridable];
            return (
              <li key={c.voterRecordId}>
                <p>
                  <strong>{c.name}</strong>: {PETITION_OUTCOME_LABELS[c.outcome]}
                  {c.voteCount === null
                    ? ""
                    : `, ${c.voteCount} vote${c.voteCount === 1 ? "" : "s"}`}
                </p>
                <p className="text-muted-foreground">
                  {c.voterRecordId}, party {c.party ?? "unknown"}, home ED{" "}
                  {c.electionDistrict ?? "unknown"}
                </p>
                <p>{effectText(c)}</p>
                {problems.length > 0 && (
                  <p role="alert" className="text-red-700 dark:text-red-400">
                    {getIneligibilityMessages(problems).join(" ")}{" "}
                    {c.blocked.length > 0
                      ? "They can't be seated here. Check the Voter ID."
                      : "Check the Voter ID. To seat them anyway, say why."}
                  </p>
                )}
                {c.blocked.length === 0 && c.overridable.length > 0 && (
                  <div className="mt-1 grid gap-1">
                    <Label htmlFor={`reason-${c.voterRecordId}`}>
                      Reason to seat {c.name}
                    </Label>
                    <Input
                      id={`reason-${c.voterRecordId}`}
                      maxLength={1000}
                      value={reasons[c.voterRecordId] ?? ""}
                      onChange={(e) =>
                        setReasons({ ...reasons, [c.voterRecordId]: e.target.value })
                      }
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {preview.tiedSeats.length > 0 && (
          <p className="text-sm">{tiedSeatsText(preview.tiedSeats)}</p>
        )}
        {preview.unmarkedSeats.length > 0 && (
          <p className="text-sm">{unmarkedSeatsText(preview.unmarkedSeats)}</p>
        )}
        {preview.staying.length > 0 && (
          <p className="text-sm">
            Not in this result, and staying on the committee:{" "}
            {preview.staying
              .map((m) => (m.seatNumber === null ? m.name : `${m.name} (seat ${m.seatNumber})`))
              .join(", ")}
            .
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button
            onClick={() => onConfirm(reasons)}
            disabled={saving || blocked || reasonMissing}
          >
            {saving ? "Recording…" : "Record result"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
