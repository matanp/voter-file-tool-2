"use client";

import React, { useState } from "react";
import { formatCalendarDate } from "@voter-file-tool/shared-validators";
import { Button } from "~/components/ui/button";
import { PETITION_OUTCOME_LABELS } from "~/lib/committees/petitionResult";
import type { RecordedPetitionResult } from "~/lib/validations/committee";
import { tiedSeatsText } from "./petitionResultText";
import { ReopenResultDialog } from "./ReopenResultDialog";

interface RecordedResultProps {
  result: RecordedPetitionResult;
  reopening: boolean;
  onFix: () => void;
  onReopen: (reason: string) => void;
}

/** A committee's recorded result, with the two ways to change it. */
export function RecordedResult({
  result,
  reopening,
  onFix,
  onReopen,
}: RecordedResultProps) {
  const [confirming, setConfirming] = useState(false);
  return (
    <section aria-labelledby="recorded-result" className="space-y-3">
      <h2 id="recorded-result" className="font-semibold">
        Recorded result
      </h2>
      {result.primaryDate && (
        <>
          <p className="text-sm">
            Primary of {formatCalendarDate(result.primaryDate, "medium")}
          </p>
          <div className="border rounded-md overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="p-2 font-medium">Candidate</th>
                  <th className="p-2 font-medium">Votes</th>
                  <th className="p-2 font-medium">Result</th>
                  <th className="p-2 font-medium">Seat</th>
                </tr>
              </thead>
              <tbody>
                {result.candidates.map((c) => (
                  <tr key={c.voterRecordId} className="border-b last:border-b-0">
                    <td className="p-2">{c.name}</td>
                    <td className="p-2 tabular-nums">{c.voteCount ?? "—"}</td>
                    <td className="p-2">{PETITION_OUTCOME_LABELS[c.outcome]}</td>
                    <td className="p-2 tabular-nums">{c.seatNumber ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.tiedSeats.length > 0 && (
            <p className="text-sm">{tiedSeatsText(result.tiedSeats)}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={onFix}>
              Fix votes or date
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirming(true)}
              disabled={result.reopenBlocked !== null}
            >
              Reopen result
            </Button>
          </div>
        </>
      )}
      {result.reopenBlocked && (
        <p className="text-sm text-muted-foreground">{result.reopenBlocked}</p>
      )}
      {confirming && (
        <ReopenResultDialog
          result={result}
          saving={reopening}
          onCancel={() => setConfirming(false)}
          onConfirm={onReopen}
        />
      )}
    </section>
  );
}
