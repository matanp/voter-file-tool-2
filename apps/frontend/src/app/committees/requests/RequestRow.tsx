"use client";
/**
 * One pending submission on the Admin requests page, in the same compact row
 * as the reported exits beside it. Reject calls `/api/committee/handleRequest`
 * here; confirming happens at a meeting record, so the row links to Meetings.
 */
import { useId, startTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { type SimpleSuccessResponse } from "@voter-file-tool/shared-validators";

import { Button } from "~/components/ui/button";
import { StatusBadge } from "~/components/ui/status-badge";
import { toast } from "~/components/ui/use-toast";
import { useApiMutation } from "~/hooks/useApiMutation";
import { formatInstantDateForDisplay } from "~/lib/dateUtils";
import { PendingRow } from "~/app/committees/workspace/tabs/pending/PendingRow";
import { EligibilityWarningsAlert } from "~/app/committees/workspace/tabs/pending/EligibilityWarningsAlert";
import { personName } from "~/app/committees/workspace/tabs/pending/PendingSubmissionItem";
import type { MembershipRequestWithDetails } from "./page";
import { REQUESTS_HEADING_ID } from "./requestsHeading";
import { readableErrorMessage } from "~/lib/apiError";

type RequestRowProps = {
  request: MembershipRequestWithDetails;
};

export const RequestRow: React.FC<RequestRowProps> = ({ request }) => {
  const router = useRouter();
  const ids = useId();

  const handleRequestMutation = useApiMutation<
    SimpleSuccessResponse,
    {
      membershipId: string;
      acceptOrReject: "reject";
    }
  >("/api/committee/handleRequest", "POST", {
    onSuccess: ({ message }) => {
      // The refresh removes this row and its focused button; move focus to
      // the page heading, as Exit Report decisions do. The toast comes after
      // the focus move so screen readers don't cut it off (accessibility/02).
      document.getElementById(REQUESTS_HEADING_ID)?.focus();
      setTimeout(() => {
        toast({
          variant: "success",
          title: "Submission rejected",
          description: message,
        });
      }, 0);
      startTransition(() => {
        router.refresh();
      });
    },
    onError: (error) => {
      toast({
        title: "Couldn't reject the submission",
        description: readableErrorMessage(error),
        variant: "destructive",
      });
    },
  });

  const handleReject = () => {
    void handleRequestMutation.mutate({
      membershipId: request.id,
      acceptOrReject: "reject",
    });
  };

  const name = personName(request.voterRecord);
  const { requestNotes: notes, replaces, eligibilityWarnings: warnings } = request;
  const hasDetails = Boolean(notes) || Boolean(replaces) || warnings.length > 0;

  return (
    <PendingRow
      labelId={`${ids}-name`}
      busy={handleRequestMutation.loading}
      name={name}
      seatNumber={request.seatNumber}
      chip={
        <StatusBadge>Submission</StatusBadge>
      }
      meta={`Submitted ${formatInstantDateForDisplay(request.submittedAt)}`}
      details={
        hasDetails ? (
          <>
            {notes && <p>{notes}</p>}
            {replaces && (
              <p>
                Replaces {replaces.name} (member ID {replaces.voterRecordId}).
                Their reported exit is listed under Reported exits; rejecting
                this candidate rejects it too.
              </p>
            )}
            <EligibilityWarningsAlert warnings={warnings} />
          </>
        ) : undefined
      }
      actions={
        <>
          <Button size="sm" asChild>
            <Link href="/admin/meetings">Confirm in Meetings</Link>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={handleReject}
            disabled={handleRequestMutation.loading}
            aria-label={`Reject ${name}`}
          >
            {handleRequestMutation.loading ? "Processing..." : "Reject"}
          </Button>
        </>
      }
    />
  );
};
