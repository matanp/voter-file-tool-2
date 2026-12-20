"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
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
import type { MeetingSubmission } from "~/lib/validations/committee";

type DecisionResult = {
  membershipId: string;
  decision: "confirm" | "reject";
  success: boolean;
  error?: string;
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
  return (
    [v.firstName, v.middleInitial, v.lastName, v.suffixName]
      .filter(Boolean)
      .join(" ") || v.VRCNUM
  );
}

interface PendingSubmissionsTableProps {
  meetingId: string;
  activeTermId: string;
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
      const res = await fetch(`/api/admin/meetings/${meetingId}/submissions`);
      if (!res.ok) throw new Error("Failed to fetch submissions");
      const data = (await res.json()) as { submissions: MeetingSubmission[] };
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
      const successes = data.results.filter((r) => r.success);
      const failures = data.results.filter((r) => !r.success);

      if (successes.length > 0) {
        toast({
          title: `${String(successes.length)} decision(s) processed`,
          variant: "success",
        });
      }
      if (failures.length > 0) {
        toast({
          title: "Some decisions failed",
          description: failures
            .map((f) => {
              const submission = submissions?.find(
                (s) => s.id === f.membershipId,
              );
              const name = submission
                ? candidateName(submission)
                : "Unknown candidate";
              return `${name}: ${f.error ?? "Unknown error"}`;
            })
            .join("; "),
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
      toast({
        title: "Couldn't process the decisions",
        description: err.message,
        variant: "destructive",
      });
      // The batch may have gone through anyway (a timeout), so show what's
      // pending now before it can be sent again.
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
    (action: "confirm" | "reject") => {
      if (selected.size === 0) {
        toast({
          title: "Nothing selected",
          description: "Select at least one submission.",
          variant: "destructive",
        });
        return;
      }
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
    // onError already reported the failure.
    decisionMutation.mutate({ decisions }).catch(() => undefined);
  }, [pendingAction, selected, rejectionNotes, decisionMutation]);

  if (loadFailed) {
    return (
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
            onClick={() => void loadSubmissions()}
            disabled={loading}
          >
            {loading ? "Retrying..." : "Retry"}
          </Button>
        }
      >
        There may be submissions waiting for a decision.
      </StatusPanel>
    );
  }

  if (submissions === null) {
    return <p className="text-sm text-muted-foreground">Loading submissions...</p>;
  }

  if (submissions.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No pending submissions for the active term.
      </p>
    );
  }

  const busy = loading || decisionMutation.loading;
  const selectedReplacements = submissions.flatMap((s) =>
    s.replaces && selected.has(s.id)
      ? [{ id: s.id, candidate: candidateName(s), replaces: s.replaces }]
      : [],
  );

  return (
    <>
      <div className="space-y-4" aria-busy={busy}>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => openConfirmDialog("confirm")}
            disabled={busy || selected.size === 0}
          >
            Confirm selected ({selected.size})
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => openConfirmDialog("reject")}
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
                    aria-label={`Select ${candidateName(s)}`}
                  />
                </TableCell>
                <TableCell className="min-w-64 space-y-1">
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
                <TableCell>
                  {s.committeeList.cityTown} · ED{" "}
                  {s.committeeList.electionDistrict} · Leg{" "}
                  {s.committeeList.legDistrict}
                </TableCell>
                <TableCell>
                  {formatInstantDateNumeric(s.submittedAt)}
                </TableCell>
                <TableCell>
                  <Input
                    placeholder="Rejection note (optional)"
                    aria-label={`Rejection note for ${candidateName(s)}`}
                    value={rejectionNotes[s.id] ?? ""}
                    onChange={(e) =>
                      setRejectionNotes((prev) => ({
                        ...prev,
                        [s.id]: e.target.value,
                      }))
                    }
                    className="h-8 text-xs"
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pendingAction === "confirm"
                ? "Confirm selected members"
                : "Reject selected members"}
            </DialogTitle>
          </DialogHeader>
          <DialogDescription className="text-foreground">
            Are you sure you want to{" "}
            <strong>{pendingAction}</strong>{" "}
            {selected.size} submission(s)?
            {pendingAction === "confirm" &&
              " Members will be immediately activated and assigned seats."}
          </DialogDescription>
          {selectedReplacements.length > 0 && (
            <div className="space-y-2 text-sm">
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
                    {r.candidate} replaces <strong>{r.replaces.name}</strong>{" "}
                    (member ID {r.replaces.voterRecordId})
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant={
                pendingAction === "reject" ? "destructive" : "default"
              }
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
    </>
  );
}
