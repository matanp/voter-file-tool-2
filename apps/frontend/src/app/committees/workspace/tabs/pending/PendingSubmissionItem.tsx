"use client";
/**
 * One submission in the Pending tab. Everyone in scope sees the candidate, the
 * submitted date, and whom they would replace. With `canDecide` (acting Admin)
 * it also shows the Admin-only context the detail carries (submitter, notes,
 * eligibility warnings) and the accept/reject controls.
 *
 * Accept and reject call the existing `POST /api/committee/handleRequest`,
 * exactly as `/committees/requests` and Meetings do: reject needs only the
 * membership id; accept needs the meeting record it was decided at (chosen,
 * or created inline, in the shared `MeetingPicker`), and the server re-runs
 * eligibility (hard stops come back as `INELIGIBLE` + reasons).
 *
 * A replacement (ticket 09) is one item: the candidate in, and the outgoing
 * member's paired Exit Report out, nested with its own confirm / reject.
 * Accepting the candidate records that exit as reported; rejecting the
 * candidate rejects the report too.
 */
import React, { useId, useState } from "react";
import Link from "next/link";
import type { SimpleApiResponse } from "@voter-file-tool/shared-validators";

import { Button } from "~/components/ui/button";
import { useApiMutation } from "~/hooks/useApiMutation";
import { formatInstantDateForDisplay } from "~/lib/dateUtils";
import { getIneligibilityMessages } from "~/lib/eligibilityMessages";
import { personName as sharedPersonName } from "~/lib/personName";
import type {
  PendingExitReport,
  PendingMembership,
} from "~/lib/validations/committee";
import { MeetingPicker } from "../../meetings/MeetingPicker";
import type { MeetingOptions } from "../../meetings/useMeetingOptions";
import { TAB_LINK_CLASS, type TabLink } from "../../tabLink";
import { PendingExitReportItem } from "./PendingExitReportItem";
import { ApiError, readableErrorMessage } from "~/lib/apiError";
import type { VoterNameParts } from "@voter-file-tool/shared-validators";

export type PendingDecision = "accept" | "reject";

type HandleRequestPayload = {
  membershipId: string;
  acceptOrReject: PendingDecision;
  meetingRecordId?: string;
};

export type PendingSubmissionItemProps = {
  submission: PendingMembership;
  /** Names the seat of a plain add. A replacement names the outgoing member's seat instead. */
  openSeatText: string;
  /** Links the seat to the Roster tab. */
  tabLink?: TabLink;
  /** Acting Admin: show Admin-only context and the accept/reject controls. */
  canDecide: boolean;
  /** The tab's shared meeting list; the accept picker loads it when it first shows. */
  meetings: MeetingOptions;
  /** Called after the server accepted the decision. */
  onDecided: (submission: PendingMembership, decision: PendingDecision) => void;
  /** After a decision on the nested Exit Report of a replacement. */
  onExitReportDecided?: (report: PendingExitReport, decision: PendingDecision) => void;
  /** Where focus lands after a nested Exit Report decision. */
  focusAfterExitDecision?: () => HTMLElement | null;
};

/** A pending item names a voter with no name "Unnamed voter". */
export function personName(p: VoterNameParts): string {
  return sharedPersonName(p, "Unnamed voter");
}

/** How a pending item names a member's seat; an active member can have none. */
export function seatText(seatNumber: number | null): string {
  return seatNumber === null ? "Unassigned" : `Seat ${seatNumber}`;
}

/** `eligibilityWarnings` entries are untyped snapshots; show their message. */
export function warningText(warning: unknown): string {
  if (warning && typeof warning === "object") {
    const w = warning as { message?: unknown; code?: unknown };
    if (typeof w.message === "string") return w.message;
    if (typeof w.code === "string") return w.code;
  }
  return typeof warning === "string" ? warning : "Unrecognized warning";
}

function decisionError(err: unknown, decision: PendingDecision): string {
  if (err instanceof ApiError && err.body?.error === "INELIGIBLE") {
    return `Cannot accept: ${getIneligibilityMessages(err.body.reasons).join(" ")}`;
  }
  return `Could not ${decision}: ${readableErrorMessage(err, "Something went wrong.")}`;
}

function submittedByText(s: PendingMembership, canDecide: boolean): string {
  if (canDecide && s.submittedBy) {
    return ` by ${s.isOwnSubmission ? "you" : (s.submittedBy.name ?? "an unnamed user")}`;
  }
  return s.isOwnSubmission ? " by you" : "";
}

export function PendingSubmissionItem({
  submission,
  openSeatText,
  tabLink,
  canDecide,
  meetings,
  onDecided,
  onExitReportDecided,
  focusAfterExitDecision,
}: PendingSubmissionItemProps) {
  const name = personName(submission);
  const ids = useId();
  const [accepting, setAccepting] = useState(false);
  const [meetingId, setMeetingId] = useState("");
  /** The picker's create step is open: it has its own Create and Cancel. */
  const [creatingMeeting, setCreatingMeeting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inFlight, setInFlight] = useState<PendingDecision | null>(null);
  /** Set once the server took the decision; the refreshed detail drops the item. */
  const [decided, setDecided] = useState<PendingDecision | null>(null);

  const mutation = useApiMutation<SimpleApiResponse, HandleRequestPayload>(
    "/api/committee/handleRequest",
    "POST",
  );

  const decide = async (decision: PendingDecision) => {
    setError(null);
    setInFlight(decision);
    try {
      await mutation.mutate({
        membershipId: submission.membershipId,
        acceptOrReject: decision,
        ...(decision === "accept" ? { meetingRecordId: meetingId } : {}),
      });
      setDecided(decision);
      onDecided(submission, decision);
    } catch (err) {
      setError(decisionError(err, decision));
    } finally {
      setInFlight(null);
    }
  };

  const openAccept = () => {
    setError(null);
    setAccepting(true);
  };

  const busy = inFlight !== null || decided !== null;
  const warnings = submission.eligibilityWarnings ?? [];
  const seat = submission.replacementExitReport
    ? seatText(submission.replacementExitReport.seatNumber)
    : submission.replacementFor
      ? null
      : openSeatText;

  return (
    <li
      className="space-y-2 rounded-md border p-3"
      aria-labelledby={`${ids}-name`}
      aria-busy={busy}
    >
      <div>
        <p id={`${ids}-name`} className="font-medium">
          {name}{" "}
          <span className="font-normal text-slate-500">
            · VRCNUM {submission.voterRecordId}
          </span>
        </p>
        <p className="text-slate-600">
          Submitted {formatInstantDateForDisplay(submission.submittedAt)}
          {submittedByText(submission, canDecide)}
        </p>
        <p className="text-slate-600">
          {submission.replacementFor && (
            <>Replaces {personName(submission.replacementFor)}</>
          )}
          {submission.replacementExitReport && " · "}
          {seat !== null &&
            (tabLink ? (
              <Link {...tabLink("roster")} className={TAB_LINK_CLASS}>
                {seat}
                <span className="sr-only"> on the Roster</span>
              </Link>
            ) : (
              seat
            ))}
        </p>
      </div>

      {submission.replacementExitReport && (
        <section aria-label={`Leaving: ${personName(submission.replacementExitReport)}`} className="space-y-1">
          <p className="font-medium">Leaving</p>
          <PendingExitReportItem
            as="div"
            report={submission.replacementExitReport}
            canDecide={canDecide}
            onDecided={(report, decision) => onExitReportDecided?.(report, decision)}
            focusAfterDecision={focusAfterExitDecision}
          />
          {canDecide && (
            <p className="text-slate-600">
              Accepting {name} records this exit as reported. Rejecting {name}{" "}
              rejects the report too, and {personName(submission.replacementExitReport)} stays.
            </p>
          )}
        </section>
      )}

      {canDecide && submission.requestNotes && (
        <p>
          <span className="font-medium">Notes:</span> {submission.requestNotes}
        </p>
      )}

      {canDecide &&
        (warnings.length > 0 ? (
          <div className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">
            <p className="font-medium">
              Eligibility: {warnings.length}{" "}
              {warnings.length === 1 ? "warning" : "warnings"} at submission
            </p>
            <ul className="mt-1 list-inside list-disc">
              {warnings.map((w, i) => (
                <li key={i}>{warningText(w)}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-slate-600">
            Eligibility: no warnings at submission
          </p>
        ))}

      {canDecide && decided && (
        <p className="font-medium">
          {decided === "accept" ? "Accepted" : "Rejected"}. Updating…
        </p>
      )}

      {canDecide && !decided && (
        <div className="space-y-2">
          {accepting && (
            <>
              <MeetingPicker
                meetings={meetings}
                value={meetingId}
                onChange={setMeetingId}
                label="Meeting"
                emptyLabel="Choose a meeting…"
                disabled={busy}
                onCreatingChange={setCreatingMeeting}
              />
              {!creatingMeeting && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => void decide("accept")}
                    disabled={busy || meetingId === ""}
                  >
                    {inFlight === "accept" ? "Accepting…" : "Confirm accept"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setAccepting(false)}
                    disabled={busy}
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </>
          )}
          {!accepting && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={openAccept}
                disabled={busy}
                aria-label={`Accept ${name}`}
              >
                Accept
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void decide("reject")}
                disabled={busy}
                aria-label={`${inFlight === "reject" ? "Rejecting" : "Reject"} ${name}`}
              >
                {inFlight === "reject" ? "Rejecting…" : "Reject"}
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
        </div>
      )}
    </li>
  );
}
