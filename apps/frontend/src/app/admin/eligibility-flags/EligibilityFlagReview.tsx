"use client";

import { useId, useState } from "react";
import Link from "next/link";

import { buildWorkspaceHref } from "~/app/committees/workspace/workspaceUrlState";
import { Button } from "~/components/ui/button";
import { Label } from "~/components/ui/label";
import { StatusBadge } from "~/components/ui/status-badge";
import { Textarea } from "~/components/ui/textarea";
import { useToast } from "~/components/ui/use-toast";
import { useApiMutation } from "~/hooks/useApiMutation";
import { formatInstantDateNumeric } from "~/lib/dateUtils";
import {
  decisionEffects,
  decisionResult,
  flagCommitteeLabel,
  flagMemberName,
  REASON_LABELS,
  STATUS_BADGE,
  type EligibilityFlagListItem,
  type ReviewDecision,
} from "./eligibilityFlagModel";
import {
  closedByMembershipEnd,
  flagReviewNotes,
  isMissingCommitteeDistrict,
  summarizeEligibilityFlag,
} from "./eligibilityFlagSummary";

type ReviewPayload = { decision: ReviewDecision; notes?: string };

const linkClass =
  "rounded-sm underline decoration-slate-300 underline-offset-2 hover:decoration-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600";

interface EligibilityFlagReviewProps {
  flag: EligibilityFlagListItem;
  onReviewed: (decision: ReviewDecision) => void;
  /** The review was refused or didn't answer, so the list may be out of date. */
  onReviewFailed: () => void;
  /** The list is refreshing, so the flag may be about to change. */
  busy?: boolean;
  /**
   * A refresh came back without this flag, so its status here is out of date
   * and it can't be decided from here.
   */
  outdated?: boolean;
  /** False in a sheet titled with the member's name. */
  showName?: boolean;
}

/**
 * One flag: why it was raised, and, while it is pending, both decisions with
 * what each does to the member and the seat. Key it by flag id, so notes typed
 * for one member are never sent with another.
 */
export function EligibilityFlagReview({
  flag,
  onReviewed,
  onReviewFailed,
  busy = false,
  outdated = false,
  showName = true,
}: EligibilityFlagReviewProps) {
  const id = useId();
  const { toast } = useToast();
  const [notes, setNotes] = useState("");

  const reviewMutation = useApiMutation<{ status: string }, ReviewPayload>(
    `/api/admin/eligibility-flags/${flag.id}/review`,
    "POST",
    {
      onSuccess: (_data, payload) => {
        if (!payload) return;
        toast({
          ...decisionResult(flag, payload.decision),
          variant: "success",
        });
        onReviewed(payload.decision);
      },
      onError: (error: Error) => {
        toast({
          title: "Couldn't review the flag",
          description: error.message,
          variant: "destructive",
        });
        onReviewFailed();
      },
    },
  );

  const handleReview = (decision: ReviewDecision) => {
    const trimmed = notes.trim();
    // onError reports the failure; mutate rejects as well.
    reviewMutation
      .mutate({ decision, ...(trimmed ? { notes: trimmed } : {}) })
      .catch(() => undefined);
  };

  const disabled = busy || reviewMutation.loading;
  const effects = decisionEffects(flag);
  const reviewNotes = flagReviewNotes(flag);
  const reviewer = flag.reviewedBy?.name ?? flag.reviewedBy?.email;
  let reviewedHow = reviewer ? ` by ${reviewer}` : "";
  if (flag.status === "RESOLVED_BY_RESCAN") {
    reviewedHow = closedByMembershipEnd(flag)
      ? " because the membership ended"
      : " by the eligibility check";
  }

  return (
    <div className="space-y-4 p-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          {showName && (
            <h2 className="break-words text-base font-semibold">
              {flagMemberName(flag)}
            </h2>
          )}
          {!outdated && (
            <StatusBadge tone={STATUS_BADGE[flag.status].tone}>
              {STATUS_BADGE[flag.status].label}
            </StatusBadge>
          )}
        </div>
        <p className="text-sm text-slate-600">
          <Link
            href={buildWorkspaceHref("/committees", new URLSearchParams(), {
              committee: flag.membership.committeeListId,
              tab: "roster",
            })}
            className={linkClass}
          >
            {flagCommitteeLabel(flag)}
          </Link>
          {flag.membership.seatNumber !== null &&
            ` · Seat ${flag.membership.seatNumber}`}
        </p>
        <p className="text-xs text-slate-500">
          Voter ID {flag.membership.voterRecordId}
        </p>
      </div>

      <div className="rounded-md bg-muted px-3 py-2 text-sm">
        <h3 className="font-medium">{REASON_LABELS[flag.reason]}</h3>
        <p>{summarizeEligibilityFlag(flag)}</p>
        <p className="mt-1 text-xs text-slate-600">
          Flagged {formatInstantDateNumeric(flag.createdAt)}
        </p>
      </div>

      {outdated ? (
        <p role="status" className="text-sm text-slate-600">
          This flag is no longer in the list shown. It may have been decided or
          resolved already. Choose another flag, or search for this member under
          “All”.
        </p>
      ) : flag.status === "PENDING" ? (
        <>
          {isMissingCommitteeDistrict(flag) && (
            <p className="text-sm text-slate-600">
              This doesn&apos;t mean the member moved: there was no committee
              district to compare with. Add the committee to the{" "}
              <Link href="/admin/lted-crosswalk" className={linkClass}>
                LTED crosswalk
              </Link>
              , then run the eligibility check again.
            </p>
          )}
          <div className="space-y-2">
            <Label htmlFor={`${id}-notes`}>Notes (optional)</Label>
            <Textarea
              id={`${id}-notes`}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={1000}
              placeholder="Add review notes"
              rows={3}
            />
          </div>
          <div className="space-y-3">
            <div className="space-y-1">
              <Button
                variant="outline"
                onClick={() => handleReview("dismiss")}
                disabled={disabled}
                aria-describedby={`${id}-dismiss`}
              >
                Dismiss flag
              </Button>
              <p id={`${id}-dismiss`} className="text-sm text-slate-600">
                {effects.dismiss}
              </p>
            </div>
            <div className="space-y-1">
              <Button
                variant="destructive"
                onClick={() => handleReview("confirm")}
                disabled={disabled}
                aria-describedby={`${id}-confirm`}
              >
                Confirm removal
              </Button>
              <p id={`${id}-confirm`} className="text-sm text-slate-600">
                {effects.confirm}
              </p>
            </div>
          </div>
        </>
      ) : (
        <div className="space-y-1 text-sm text-slate-600">
          <p>
            {STATUS_BADGE[flag.status].label}
            {reviewedHow}
            {flag.reviewedAt &&
              ` on ${formatInstantDateNumeric(flag.reviewedAt)}`}
          </p>
          {reviewNotes && (
            <p className="whitespace-pre-wrap break-words">
              Notes: {reviewNotes}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
