"use client";

import React, { useState } from "react";
import { parseCalendarDateInput } from "@voter-file-tool/shared-validators";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { useToast } from "~/components/ui/use-toast";
import { useApiMutation } from "~/hooks/useApiMutation";
import { useApiQuery } from "~/hooks/useApiQuery";
import { track } from "~/lib/analytics";
import { ApiError, readableErrorMessage } from "~/lib/apiError";
import type {
  PetitionResultDetail,
  PetitionResultPreview,
  PreviewPetitionResultData,
  RecordPetitionResultData,
  ReopenPetitionResultData,
} from "~/lib/validations/committee";
import {
  type CandidateRow,
  CandidateVotesTable,
  newCandidateRow,
} from "./CandidateVotesTable";
import { ConfirmResultDialog } from "./ConfirmResultDialog";
import { RecordedResult } from "./RecordedResult";

const API = "/api/admin/petition-outcomes";

interface CommitteePetitionProps {
  committeeListId: number;
  committeeName: string;
  maxSeats: number;
}

/** One committee's petition result: enter it, or see, fix and reopen the recorded one. */
export function CommitteePetition({
  committeeListId,
  committeeName,
  maxSeats,
}: CommitteePetitionProps) {
  const { toast } = useToast();
  const detail = useApiQuery<PetitionResultDetail>(
    `${API}?committeeListId=${committeeListId}`,
  );
  const [primaryDate, setPrimaryDate] = useState("");
  const [candidates, setCandidates] = useState<CandidateRow[]>([]);
  const [fixing, setFixing] = useState(false);
  /** The preview on screen, with exactly what it was made from. */
  const [confirming, setConfirming] = useState<{
    sent: PreviewPetitionResultData;
    preview: PetitionResultPreview;
  } | null>(null);

  const refuse = (title: string, description: string) =>
    toast({ title, description, variant: "destructive" });
  const reload = () => void detail.refetch().catch(() => undefined);

  const preview = useApiMutation<PetitionResultPreview, PreviewPetitionResultData>(
    `${API}/preview`,
    "POST",
    {
      onSuccess: (result, sent) => sent && setConfirming({ sent, preview: result }),
      onError: (error) =>
        refuse("Can't record this result", readableErrorMessage(error)),
    },
  );
  const record = useApiMutation<unknown, RecordPetitionResultData>(
    `${API}/record`,
    "POST",
    {
      timeout: 30_000,
      onSuccess: () => {
        toast({ title: "Result recorded", variant: "success" });
        setConfirming(null);
        reload();
      },
      onError: (error) => {
        refuse("Couldn't record the result", readableErrorMessage(error));
        if (error instanceof ApiError && error.status === 409) setConfirming(null);
        // A request that got no answer may still have saved.
        reload();
      },
    },
  );
  const correct = useApiMutation<unknown, PreviewPetitionResultData>(
    `${API}/correct`,
    "POST",
    {
      onSuccess: () => {
        toast({ title: "Result updated", variant: "success" });
        setFixing(false);
        reload();
      },
      onError: (error) =>
        refuse("Couldn't update the result", readableErrorMessage(error)),
    },
  );
  const reopen = useApiMutation<unknown, ReopenPetitionResultData>(
    `${API}/reopen`,
    "POST",
    {
      timeout: 30_000,
      onSuccess: () => {
        toast({ title: "Result reopened", variant: "success" });
        reload();
      },
      onError: (error) => {
        refuse("Couldn't reopen the result", readableErrorMessage(error));
        reload();
      },
    },
  );

  if (!detail.data) {
    return detail.error ? (
      <div role="alert" className="space-y-2 text-sm">
        <p>Couldn&apos;t load this committee.</p>
        <Button type="button" variant="outline" size="sm" onClick={reload}>
          Try again
        </Button>
      </div>
    ) : (
      <p className="text-sm text-muted-foreground">Loading…</p>
    );
  }
  const { members, result } = detail.data;

  /** Fills the form from the recorded result, to fix it or to enter it again. */
  const fillFromResult = () => {
    // Left open when a recording saved but its answer was lost.
    setConfirming(null);
    if (!result?.primaryDate) return;
    setPrimaryDate(result.primaryDate);
    setCandidates(
      result.candidates.map(({ voterRecordId, name, voteCount }) =>
        newCandidateRow({ voterRecordId, name, voteCount: voteCount ?? undefined }),
      ),
    );
  };

  const submit = () => {
    const filled = candidates.filter((c) => c.voterRecordId.trim() !== "");
    if (candidates.some((c) => c.voterRecordId.trim() === "" && c.voteCount !== undefined)) {
      refuse(
        "A candidate has no Voter ID",
        "One row has votes but no Voter ID. Enter the ID, or remove the row.",
      );
      return;
    }
    if (filled.length === 0) {
      refuse("Add a candidate", "Add at least one candidate with a Voter ID.");
      return;
    }
    const day = parseCalendarDateInput(primaryDate);
    if (!day) {
      refuse("Enter the primary date", "Enter the date the primary was held.");
      return;
    }
    const data: PreviewPetitionResultData = {
      committeeListId,
      primaryDate: day,
      candidates: filled.map((c) => ({
        voterRecordId: c.voterRecordId.trim(),
        voteCount: c.voteCount,
      })),
    };
    // Each mutation's onError tells the user.
    void (fixing ? correct : preview).mutate(data).catch(() => undefined);
  };

  const confirm = (reasons: Record<string, string>) => {
    if (!confirming) return;
    const { sent } = confirming;
    const trackOutcome = (outcome: "success" | "error") =>
      track("petition_outcome_recorded", {
        outcome,
        candidate_count: sent.candidates.length,
      });
    record
      .mutate({
        ...sent,
        candidates: sent.candidates.map((c) => {
          const overrideReason = reasons[c.voterRecordId]?.trim();
          return overrideReason ? { ...c, overrideReason } : c;
        }),
        previewToken: confirming.preview.previewToken,
      })
      .then(
        () => trackOutcome("success"),
        () => trackOutcome("error"),
      );
  };

  const onCommittee = (
    <div className="grid gap-1 text-sm">
      <p className="font-medium">On the committee now</p>
      {members.length === 0 ? (
        <p className="text-muted-foreground">No members.</p>
      ) : (
        <ul className="list-disc pl-5" aria-label="On the committee now">
          {members.map((m) => (
            <li key={m.voterRecordId}>
              {m.seatNumber === null ? "" : `Seat ${m.seatNumber}: `}
              {m.name} ({m.voterRecordId})
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  if (result && !fixing) {
    return (
      <>
        {onCommittee}
        <RecordedResult
          result={result}
          reopening={reopen.loading}
          onFix={() => {
            fillFromResult();
            setFixing(true);
          }}
          onReopen={(reason) => {
            fillFromResult();
            void reopen.mutate({ committeeListId, reason }).catch(() => undefined);
          }}
        />
      </>
    );
  }

  const busy = preview.loading || correct.loading;
  return (
    <>
      {onCommittee}
      <div className="grid gap-2">
        <Label htmlFor="primaryDate">Primary date</Label>
        <Input
          id="primaryDate"
          type="date"
          value={primaryDate}
          onChange={(e) => setPrimaryDate(e.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">Candidates</h2>
          {!fixing && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCandidates([...candidates, newCandidateRow()])}
            >
              Add candidate
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {fixing
            ? "To change who ran or who won, cancel and reopen the result instead."
            : `Enter everyone who petitioned for this committee. The top ${maxSeats} win. With ${maxSeats} or fewer, all are unopposed and votes are optional.`}
        </p>
        <CandidateVotesTable
          candidates={candidates}
          onChange={setCandidates}
          votesOnly={fixing}
        />
      </div>
      <div className="flex gap-2">
        <Button onClick={submit} disabled={busy}>
          {fixing ? "Save changes" : "Check result"}
        </Button>
        {fixing && (
          <Button variant="outline" onClick={() => setFixing(false)} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
      {confirming && (
        <ConfirmResultDialog
          committeeName={committeeName}
          primaryDate={confirming.sent.primaryDate}
          preview={confirming.preview}
          saving={record.loading}
          onCancel={() => setConfirming(null)}
          onConfirm={confirm}
        />
      )}
    </>
  );
}
