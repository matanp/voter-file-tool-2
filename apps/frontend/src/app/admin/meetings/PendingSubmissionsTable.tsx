"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { hasLegDistrict } from "@voter-file-tool/shared-validators";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "~/components/ui/dialog";
import { StatusPanel } from "~/components/ui/status-panel";
import { useToast } from "~/components/ui/use-toast";
import { useApiMutation } from "~/hooks/useApiMutation";
import { EligibilityWarningsAlert } from "~/app/committees/workspace/tabs/pending/EligibilityWarningsAlert";
import { formatInstantDateNumeric } from "~/lib/dateUtils";
import {
  fetchApi,
  parseApiResponse,
  readableErrorMessage,
} from "~/lib/apiError";
import { personName } from "~/lib/personName";
import { RequestTimeoutError } from "~/lib/requestTimeoutError";
import type { MeetingSubmission } from "~/lib/validations/committee";

type DecisionResult = {
  membershipId: string;
  decision: "confirm" | "reject";
  success: boolean;
  error?: string;
  /** The confirm failed and rejected the candidate (committee full). */
  autoRejected?: true;
};

type DecisionPayload = {
  decisions: Array<{
    membershipId: string;
    decision: "confirm" | "reject";
    rejectionNote?: string;
  }>;
};

/** The candidate's full name, or their VRCNUM when the record has none. */
function candidateName({ voterRecord: v }: MeetingSubmission): string {
  return personName(v, v.VRCNUM);
}

function committeeLabel({ committeeList: c }: MeetingSubmission): string {
  const leg = hasLegDistrict(c) ? ` · Leg ${String(c.legDistrict)}` : "";
  return `${c.cityTown} · ED ${String(c.electionDistrict)}${leg}`;
}

/**
 * The candidate's name, plus the committee when the same voter has another
 * pending row, so labels and messages say which row they mean.
 */
function rowName(s: MeetingSubmission, all: MeetingSubmission[]): string {
  const repeated = all.some(
    (other) => other.id !== s.id && other.voterRecordId === s.voterRecordId,
  );
  return repeated
    ? `${candidateName(s)} (${committeeLabel(s)})`
    : candidateName(s);
}

/** One line per failed decision, saying what happened to the request. */
function failureLine(
  failure: DecisionResult,
  all: MeetingSubmission[],
): string {
  const s = all.find((x) => x.id === failure.membershipId);
  const who = s
    ? `${candidateName(s)} (${committeeLabel(s)})`
    : "Unknown candidate";
  const why = (failure.error ?? "Unknown error").replace(/\.$/, "");
  if (!failure.autoRejected) return `${who}: ${why}.`;
  return s?.replaces
    ? `${who}: ${why}, so the request was rejected. ${s.replaces.name}'s exit report is still pending.`
    : `${who}: ${why}, so the request was rejected.`;
}

/** Failures shown in the toast before "and N more", so it fits on screen. */
const SHOWN_FAILURES = 5;

function failureSummary(
  failures: DecisionResult[],
  all: MeetingSubmission[],
): string {
  const lines = failures
    .slice(0, SHOWN_FAILURES)
    .map((f) => failureLine(f, all));
  const more = failures.length - SHOWN_FAILURES;
  if (more > 0) {
    lines.push(
      `And ${String(more)} more; the list shows which requests are still pending.`,
    );
  }
  return lines.join(" ");
}

interface PendingSubmissionsTableProps {
  meetingId: string;
}

export function PendingSubmissionsTable({
  meetingId,
}: PendingSubmissionsTableProps) {
  const { toast } = useToast();
  /** Null until the first successful load. */
  const [submissions, setSubmissions] = useState<MeetingSubmission[] | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  /** Identifies the newest load, so an older or unmounted one is ignored. */
  const latestLoad = useRef(0);
  /** Stays mounted through every state, so focus has somewhere to go. */
  const regionRef = useRef<HTMLDivElement>(null);
  /** The button that opened the dialog, or the region once a batch is sent. */
  const focusAfterDialog = useRef<HTMLElement | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rejectionNotes, setRejectionNotes] = useState<Record<string, string>>(
    {},
  );
  const [showConfirm, setShowConfirm] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    "confirm" | "reject" | null
  >(null);

  const loadSubmissions = useCallback(async () => {
    const load = ++latestLoad.current;
    setLoading(true);
    try {
      const res = await fetchApi(`/api/admin/meetings/${meetingId}/submissions`);
      const data = (await parseApiResponse(res)) as {
        submissions: MeetingSubmission[];
      };
      if (load !== latestLoad.current) return;
      const ids = new Set(data.submissions.map((s) => s.id));
      setSubmissions(data.submissions);
      setSelected((prev) => new Set([...prev].filter((id) => ids.has(id))));
      setLoadFailed(false);
    } catch {
      if (load !== latestLoad.current) return;
      setLoadFailed(true);
    }
    setLoading(false);
  }, [meetingId]);

  useEffect(() => {
    const loadCounter = latestLoad;
    void loadSubmissions();
    return () => {
      loadCounter.current++;
    };
  }, [loadSubmissions]);

  const decisionMutation = useApiMutation<
    { results: DecisionResult[] },
    DecisionPayload
  >(`/api/admin/meetings/${meetingId}/decisions`, "POST", {
    onSuccess: (data) => {
      const succeeded = data.results.filter((r) => r.success).length;
      const failures = data.results.filter((r) => !r.success);

      // One toast: only one shows at a time, so a second would hide the first.
      if (failures.length === 0) {
        toast({
          title: `${String(succeeded)} decision(s) processed`,
          variant: "success",
        });
      } else {
        toast({
          title:
            succeeded > 0
              ? `${String(succeeded)} decision(s) processed, ${String(failures.length)} failed`
              : `${String(failures.length)} decision(s) failed`,
          description: failureSummary(failures, submissions ?? []),
          variant: "destructive",
        });
      }

      setSelected(new Set());
      setShowConfirm(false);
      // A failed decision can still change the list: a confirm on a full
      // committee rejects the candidate.
      void loadSubmissions();
    },
    onError: (err: Error) => {
      // The server carries on after the client gives up waiting.
      const timedOut = err instanceof RequestTimeoutError;
      toast({
        title: timedOut
          ? "This is taking longer than expected"
          : "Couldn't process the decisions",
        description: timedOut
          ? "Some decisions may have gone through. Check the list before trying again."
          : readableErrorMessage(err),
        variant: "destructive",
      });
      if (timedOut) setSelected(new Set());
      setShowConfirm(false);
      void loadSubmissions();
    },
  });

  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelected((prev) =>
      prev.size === submissions?.length
        ? new Set()
        : new Set(submissions?.map((s) => s.id)),
    );
  }, [submissions]);

  const openConfirmDialog = useCallback(
    (action: "confirm" | "reject", opener: HTMLElement) => {
      if (selected.size === 0) {
        toast({
          title: "Nothing selected",
          description: "Select at least one submission.",
          variant: "destructive",
        });
        return;
      }
      focusAfterDialog.current = opener;
      setPendingAction(action);
      setShowConfirm(true);
    },
    [selected, toast],
  );

  const handleSubmitDecisions = useCallback(() => {
    if (!pendingAction || selected.size === 0) return;
    const decisions = Array.from(selected).map((membershipId) => ({
      membershipId,
      decision: pendingAction,
      ...(pendingAction === "reject" && rejectionNotes[membershipId]
        ? { rejectionNote: rejectionNotes[membershipId] }
        : {}),
    }));
    // The opener may be disabled once the list reloads, so focus the list.
    focusAfterDialog.current = regionRef.current;
    // onError already reported the failure.
    decisionMutation.mutate({ decisions }).catch(() => undefined);
  }, [pendingAction, selected, rejectionNotes, decisionMutation]);

  const region = (content: React.ReactNode) => (
    <div
      ref={regionRef}
      role="region"
      aria-label="Pending submissions"
      tabIndex={-1}
      className="outline-none"
    >
      {content}
    </div>
  );

  if (loadFailed) {
    return region(
      <StatusPanel
        size="section"
        icon={TriangleAlert}
        tone="danger"
        role="alert"
        title="Couldn't load submissions"
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              // Leave the error state so a second failure re-mounts the
              // alert and is announced again.
              setLoadFailed(false);
              setSubmissions(null);
              regionRef.current?.focus();
              void loadSubmissions();
            }}
            disabled={loading}
          >
            {loading ? "Retrying..." : "Retry"}
          </Button>
        }
      >
        There may be submissions waiting for a decision.
      </StatusPanel>,
    );
  }

  if (submissions === null) {
    return region(
      <p className="text-sm text-muted-foreground">Loading submissions...</p>,
    );
  }

  if (submissions.length === 0) {
    return region(
      <p className="text-sm text-muted-foreground">
        No pending submissions for the active term.
      </p>,
    );
  }

  const busy = loading || decisionMutation.loading;
  const selectedReplacements = submissions.flatMap((s) =>
    s.replaces && selected.has(s.id)
      ? [{ id: s.id, candidate: candidateName(s), replaces: s.replaces }]
      : [],
  );

  return region(
    <>
      <div className="space-y-4" aria-busy={busy}>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={(e) => openConfirmDialog("confirm", e.currentTarget)}
            disabled={busy || selected.size === 0}
          >
            Confirm selected ({selected.size})
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={(e) => openConfirmDialog("reject", e.currentTarget)}
            disabled={busy || selected.size === 0}
          >
            Reject selected ({selected.size})
          </Button>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <Checkbox
                  checked={
                    selected.size === submissions.length &&
                    submissions.length > 0
                  }
                  onCheckedChange={toggleSelectAll}
                  aria-label="Select all submissions"
                />
              </TableHead>
              <TableHead>Name</TableHead>
              <TableHead>VRCNUM</TableHead>
              <TableHead>Committee</TableHead>
              <TableHead>Submitted</TableHead>
              <TableHead>Rejection Note</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {submissions.map((s) => (
              <TableRow key={s.id}>
                <TableCell>
                  <Checkbox
                    checked={selected.has(s.id)}
                    onCheckedChange={() => toggleSelect(s.id)}
                    aria-label={`Select ${rowName(s, submissions)}`}
                  />
                </TableCell>
                <TableCell className="min-w-48 space-y-1">
                  <p>{candidateName(s)}</p>
                  {s.replaces && (
                    <p className="font-medium">
                      Replaces {s.replaces.name} (member ID{" "}
                      {s.replaces.voterRecordId})
                    </p>
                  )}
                  {s.requestNotes && (
                    <p className="whitespace-pre-line break-words text-muted-foreground">
                      Notes: {s.requestNotes}
                    </p>
                  )}
                  <EligibilityWarningsAlert warnings={s.eligibilityWarnings} />
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {s.voterRecord.VRCNUM}
                </TableCell>
                <TableCell>{committeeLabel(s)}</TableCell>
                <TableCell>{formatInstantDateNumeric(s.submittedAt)}</TableCell>
                <TableCell>
                  <Input
                    placeholder="Rejection note (optional)"
                    aria-label={`Rejection note for ${rowName(s, submissions)}`}
                    value={rejectionNotes[s.id] ?? ""}
                    onChange={(e) =>
                      setRejectionNotes((prev) => ({
                        ...prev,
                        [s.id]: e.target.value,
                      }))
                    }
                    className="h-8 min-w-40 text-xs"
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Dialog
        open={showConfirm}
        onOpenChange={(open) => {
          // Stay open while the batch is sending; it closes when it settles.
          if (!open && decisionMutation.loading) return;
          setShowConfirm(open);
        }}
      >
        <DialogContent
          hideClose={decisionMutation.loading}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            focusAfterDialog.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {pendingAction === "confirm"
                ? "Confirm selected members"
                : "Reject selected members"}
            </DialogTitle>
          </DialogHeader>
          <DialogDescription asChild className="text-foreground">
            <div className="space-y-4">
              <p>
                Are you sure you want to <strong>{pendingAction}</strong>{" "}
                {selected.size} submission(s)?
                {pendingAction === "confirm" &&
                  " Members will be immediately activated and assigned seats."}
              </p>
              {selectedReplacements.length > 0 && (
                <div className="space-y-2">
                  <p>
                    {pendingAction === "confirm"
                      ? "Confirming a replacement also ends the replaced member's membership, as reported:"
                      : "Rejecting a replacement also rejects the replaced member's exit report, so they stay on the committee:"}
                  </p>
                  <ul
                    aria-label="Replacements"
                    className="max-h-60 list-inside list-disc space-y-1 overflow-y-auto"
                  >
                    {selectedReplacements.map((r) => (
                      <li key={r.id}>
                        {r.candidate} replaces{" "}
                        <strong>{r.replaces.name}</strong> (member ID{" "}
                        {r.replaces.voterRecordId})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </DialogDescription>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowConfirm(false)}
              disabled={decisionMutation.loading}
            >
              Cancel
            </Button>
            <Button
              variant={pendingAction === "reject" ? "destructive" : "default"}
              onClick={handleSubmitDecisions}
              disabled={decisionMutation.loading}
            >
              {decisionMutation.loading
                ? "Processing..."
                : pendingAction === "confirm"
                  ? "Confirm"
                  : "Reject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>,
  );
}
