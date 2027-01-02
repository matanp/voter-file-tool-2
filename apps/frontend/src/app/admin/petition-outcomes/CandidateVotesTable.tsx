"use client";

import React from "react";
import { Trash2 } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";

export interface CandidateRow {
  id: string;
  voterRecordId: string;
  /** Known only for a result that is already recorded. */
  name?: string;
  voteCount: number | undefined;
}

let rowCount = 0;
export const newCandidateRow = (row: Partial<CandidateRow> = {}): CandidateRow => ({
  voterRecordId: "",
  voteCount: undefined,
  ...row,
  id: `candidate-${++rowCount}`,
});

interface CandidateVotesTableProps {
  candidates: CandidateRow[];
  onChange: (candidates: CandidateRow[]) => void;
  /** Only the votes can be edited, as when fixing a recorded result. */
  votesOnly?: boolean;
}

export function CandidateVotesTable({
  candidates,
  onChange,
  votesOnly = false,
}: CandidateVotesTableProps) {
  const update = (id: string, patch: Partial<CandidateRow>) =>
    onChange(candidates.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  return (
    <div className="border rounded-md">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50">
            <th className="text-left p-2 font-medium">
              {votesOnly ? "Candidate" : "Voter ID (VRCNUM)"}
            </th>
            <th className="text-left p-2 font-medium">Vote count</th>
            {!votesOnly && <th className="w-10 p-2" />}
          </tr>
        </thead>
        <tbody>
          {candidates.map((row, i) => (
            <tr key={row.id} className="border-b last:border-b-0">
              <td className="p-2">
                {votesOnly ? (
                  row.name ?? row.voterRecordId
                ) : (
                  <Input
                    value={row.voterRecordId}
                    onChange={(e) => update(row.id, { voterRecordId: e.target.value })}
                    onBlur={(e) => update(row.id, { voterRecordId: e.target.value.trim() })}
                    placeholder="VRCNUM"
                    aria-label={`Voter ID, candidate ${i + 1}`}
                    className="font-mono"
                  />
                )}
              </td>
              <td className="p-2">
                <Input
                  type="number"
                  min={0}
                  value={row.voteCount ?? ""}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    update(row.id, {
                      voteCount: Number.isFinite(parsed) ? parsed : undefined,
                    });
                  }}
                  aria-label={`Votes, ${votesOnly ? (row.name ?? row.voterRecordId) : `candidate ${i + 1}`}`}
                />
              </td>
              {!votesOnly && (
                <td className="p-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => onChange(candidates.filter((c) => c.id !== row.id))}
                    aria-label={`Remove candidate ${i + 1}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
