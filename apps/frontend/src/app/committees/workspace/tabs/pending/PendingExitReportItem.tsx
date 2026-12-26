"use client";
/**
 * One pending Exit Report in the Pending tab. Everyone in scope sees the
 * member, the kind, and when it was reported. With `canDecide` (acting Admin)
 * it also shows the Admin-only context the detail carries (reporter, reason,
 * notes, resignation details) and the controls:
 *
 * - Confirm records the exit exactly as reported
 *   (`/api/committee/exitReport/confirm`). There is no editing: a report with a
 *   mistake is rejected and the Leader files it again.
 * - Reject calls `/api/committee/exitReport/reject`; the Leader can report again.
 *
 * Both go through the same modal: it states what the decision does, takes an
 * optional note (audited with the decision), stays open while the request runs
 * and shows a failure inside it, and closes once the server accepts.
 *
 * Both echo the report's `reportedAt`, so a report that changed since the
 * detail loaded is refused with "This member changed, refresh."
 *
 * A resignation's Resignation Letter (ticket 08) shows as "View letter" for
 * everyone who sees the report, and again in the Confirm step so the Admin
 * can read it first. Confirming keeps it; rejecting clears it.
 *
 * A replacement's outgoing half (ticket 09) names its candidate. Deciding it
 * alone leaves the candidate pending as an ordinary add. The workspace's
 * Pending tab renders it inside the candidate's item (`as="div"`).
 */
import { formatCalendarDate } from "@voter-file-tool/shared-validators";
import React, { useId, useRef, useState } from "react";
import Link from "next/link";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Badge } from "~/components/ui/badge";
import { StatusBadge } from "~/components/ui/status-badge";
import { Button } from "~/components/ui/button";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import {
  formatInstantDateForDisplay,
} from "~/lib/dateUtils";
import { REMOVAL_REASON_LABELS } from "~/lib/removalReasonLabels";
import type { PendingExitReport } from "~/lib/validations/committee";
import { confirmExitReport, rejectExitReport } from "../../adapters";
import { ViewLetterLink } from "../../drawer/ResignationLetterField";
import { TAB_LINK_CLASS, type TabLink } from "../../tabLink";
import {
  personName,
  seatText,
  type PendingDecision,
} from "./PendingSubmissionItem";
import { PendingRow } from "./PendingRow";

export type PendingExitReportItemProps = {
  report: PendingExitReport;
  /** Acting Admin: show Admin-only context and the confirm/reject controls. */
  canDecide: boolean;
  /** After the server accepted the confirmation or rejection. */
  onDecided: (report: PendingExitReport, decision: PendingDecision) => void;
  /**
   * Where focus lands after a successful decision, since the buttons that
   * opened the dialog are gone and the parent's refresh removes this item.
   * Return a focusable element that outlives it (a section heading with
   * `tabIndex={-1}`); a null falls back to the item's "Confirmed. Updating…"
   * line.
   */
  focusAfterDecision?: () => HTMLElement | null;
  /**
   * "card" (default) is the workspace Pending tab's bordered item; "row" is
   * the compact `PendingRow` the Admin requests page lists it in.
   */
  layout?: "card" | "row";
  /** `div` when nested inside a replacement's submission item (card layout). */
  as?: "li" | "div";
  /** Links the seat to the Roster tab (card layout). */
  tabLink?: TabLink;
};

function reportedByText(
  report: PendingExitReport,
  canDecide: boolean,
): string {
  if (report.isOwnReport) return " by you";
  if (canDecide && report.reportedBy)
    return ` by ${report.reportedBy.name ?? "an unnamed user"}`;
  return "";
}

const METHOD_LABELS = { EMAIL: "email", MAIL: "mail" } as const;

export function PendingExitReportItem({
  report,
  canDecide,
  onDecided,
  focusAfterDecision,
  layout = "card",
  as: Container = "li",
  tabLink,
}: PendingExitReportItemProps) {
  const ids = useId();
  const name = personName(report);
  const [step, setStep] = useState<"idle" | PendingDecision>("idle");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [decided, setDecided] = useState<PendingDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const decidedLineRef = useRef<HTMLParagraphElement>(null);
  // The dialog is opened from plain buttons, not a Radix Trigger, so focus is
  // returned by hand: to the opening button on cancel.
  const openerRef = useRef<HTMLButtonElement | null>(null);

  const decide = async (decision: PendingDecision) => {
    setBusy(true);
    setError(null);
    const outcome =
      decision === "accept"
        ? await confirmExitReport(report, note)
        : await rejectExitReport(report, note);
    setBusy(false);
    if (outcome.ok) {
      setDecided(decision);
      onDecided(report, decision);
    } else {
      const verb = decision === "accept" ? "confirm" : "reject";
      setError(
        `Could not ${verb}: ${outcome.kind === "error" ? outcome.message : "Something went wrong."}`,
      );
    }
  };

  const kindLabel = report.kind === "RESIGNATION" ? "Resignation" : "Removal";
  const kindWord = kindLabel.toLowerCase();

  const openDecision = (decision: PendingDecision, opener: HTMLButtonElement) => {
    openerRef.current = opener;
    setNote("");
    setError(null);
    setStep(decision);
  };

  const dialogStep = step === "idle" ? null : step;
  const candidateName = report.replacement ? personName(report.replacement) : null;
  const replacedByLine = candidateName
    ? `Replaced by ${candidateName} if their submission is accepted`
    : null;

  const letterLine = report.kind === "RESIGNATION" && (
    <p data-testid="pending-exit-letter">
      {report.letter ? (
        <>
          <span className="font-medium">Letter:</span> {report.letter.fileName}{" "}
          <ViewLetterLink
            membershipId={report.membershipId}
            fileName={report.letter.fileName}
          />
        </>
      ) : (
        <span className="text-slate-600">No letter attached</span>
      )}
    </p>
  );

  const hasAdminDetails =
    canDecide &&
    (Boolean(report.removalReason) ||
      Boolean(report.removalNotes) ||
      (report.kind === "RESIGNATION" &&
        (report.resignationDateReceived != null ||
          report.resignationMethod != null)));

  const adminDetails = hasAdminDetails && (
    <div className="space-y-0.5">
      {report.removalReason && (
        <p>
          <span className="font-medium">Reason:</span>{" "}
          {REMOVAL_REASON_LABELS[report.removalReason]}
        </p>
      )}
      {report.removalNotes && (
        <p>
          <span className="font-medium">Notes:</span> {report.removalNotes}
        </p>
      )}
      {report.kind === "RESIGNATION" &&
        (report.resignationDateReceived != null ||
          report.resignationMethod != null) && (
          <p>
            <span className="font-medium">Received:</span>{" "}
            {report.resignationDateReceived
              ? formatCalendarDate(report.resignationDateReceived, "medium")
              : "date not given"}
            {report.resignationMethod
              ? ` by ${METHOD_LABELS[report.resignationMethod]}`
              : ""}
          </p>
        )}
    </div>
  );

  const decidedLine = (
    <p ref={decidedLineRef} tabIndex={-1} className="font-medium outline-none">
      {decided === "accept" ? "Confirmed" : "Rejected"}. Updating…
    </p>
  );

  const decisionButtons = (
    <>
      <Button
        size="sm"
        onClick={(e) => openDecision("accept", e.currentTarget)}
        aria-label={`Confirm ${kindWord} of ${name}`}
      >
        Confirm
      </Button>
      <Button
        size="sm"
        variant="outline"
        onClick={(e) => openDecision("reject", e.currentTarget)}
        aria-label={`Reject ${kindWord} report for ${name}`}
      >
        Reject
      </Button>
    </>
  );

  const dialog = (
    <AlertDialog
      open={canDecide && !decided && dialogStep !== null}
      onOpenChange={(next) => {
        if (!next && !busy) setStep("idle");
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          const target = decided
            ? (focusAfterDecision?.() ?? decidedLineRef.current)
            : openerRef.current;
          target?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {dialogStep === "reject"
              ? `Reject ${kindWord} report for ${name}?`
              : `Confirm ${kindWord} of ${name}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {dialogStep === "reject"
              ? `The member stays on the committee and the Leader can report the ${kindWord} again.`
              : `Record this ${kindWord} exactly as reported? To change anything, reject it so the Leader can report it again.`}
            {candidateName &&
              ` ${candidateName} stays pending as an ordinary add, no longer replacing ${name}.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {report.kind === "RESIGNATION" && (
          <p className="text-sm">
            {report.letter ? (
              <>
                {dialogStep === "reject"
                  ? "The attached letter is removed with the report: "
                  : "Letter attached: "}
                <span className="font-medium">{report.letter.fileName}</span>{" "}
                <ViewLetterLink
                  membershipId={report.membershipId}
                  fileName={report.letter.fileName}
                />
              </>
            ) : (
              "No letter attached."
            )}
          </p>
        )}
        <div className="grid gap-1">
          <Label htmlFor={`${ids}-note`}>Note (optional)</Label>
          <Textarea
            id={`${ids}-note`}
            rows={2}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={busy}
          />
        </div>
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <Button
            onClick={() => dialogStep && void decide(dialogStep)}
            disabled={busy}
          >
            {dialogStep === "reject"
              ? busy
                ? "Rejecting…"
                : "Yes, reject report"
              : busy
                ? "Confirming…"
                : `Confirm ${kindWord}`}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  if (layout === "row") {
    return (
      <PendingRow
        labelId={`${ids}-name`}
        busy={busy}
        name={name}
        seatNumber={report.seatNumber}
        chip={<StatusBadge>{kindLabel}</StatusBadge>}
        meta={
          <>
            Reported {formatInstantDateForDisplay(report.reportedAt)}
            {reportedByText(report, canDecide)}
          </>
        }
        details={
          replacedByLine !== null || letterLine || adminDetails ? (
            <>
              {replacedByLine && <p>{replacedByLine}</p>}
              {letterLine}
              {adminDetails}
            </>
          ) : undefined
        }
        actions={
          canDecide ? (decided ? decidedLine : decisionButtons) : undefined
        }
      >
        {dialog}
      </PendingRow>
    );
  }

  return (
    <Container
      className="space-y-2 rounded-md border p-3"
      aria-labelledby={`${ids}-name`}
      aria-busy={busy}
    >
      <div>
        <p id={`${ids}-name`} className="font-medium">
          {name}
          <span className="font-normal text-slate-500">
            {" · "}
            {tabLink ? (
              <Link {...tabLink("roster")} className={TAB_LINK_CLASS}>
                {seatText(report.seatNumber)}
                <span className="sr-only"> on the Roster</span>
              </Link>
            ) : (
              seatText(report.seatNumber)
            )}
          </span>
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600">
          <Badge
            variant={report.kind === "REMOVAL" ? "outline" : "secondary"}
            hoverable={false}
          >
            {kindLabel}
          </Badge>{" "}
          <span>
            Reported {formatInstantDateForDisplay(report.reportedAt)}
            {reportedByText(report, canDecide)}
          </span>
        </div>
        {candidateName && (
          <p className="mt-1 text-slate-600">{replacedByLine}</p>
        )}
      </div>

      {letterLine}

      {adminDetails}

      {canDecide && decided && decidedLine}

      {canDecide && !decided && (
        <div className="flex flex-wrap gap-2">{decisionButtons}</div>
      )}

      {dialog}
    </Container>
  );
}
