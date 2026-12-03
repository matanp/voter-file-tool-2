"use client";
/**
 * One committee's pending Exit Reports on the Admin queue. Reuses the
 * workspace Pending tab's item in its compact row layout, matching the
 * submissions' rows (confirm exactly as reported, or reject), and
 * refreshes the server-rendered page after a decision. The refresh removes the
 * decided item, so focus moves to the page heading and the outcome is
 * announced with the app-wide toast (a live region that outlives the refresh).
 *
 * The toast is shown after focus has moved, not when the decision lands: a focus
 * change makes screen readers cut off whatever they were saying, so a toast shown
 * first could be lost under "Pending requests, heading" (accessibility/02).
 */
import React, { startTransition, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";

import type { PendingExitReport } from "~/lib/validations/committee";
import { PendingExitReportItem } from "~/app/committees/workspace/tabs/pending/PendingExitReportItem";
import {
  personName,
  type PendingDecision,
} from "~/app/committees/workspace/tabs/pending/PendingSubmissionItem";
import { toast } from "~/components/ui/use-toast";
import { REQUESTS_HEADING_ID } from "./requestsHeading";

/**
 * If the refresh removes the item before its dialog finishes closing, the dialog
 * never hands focus over; show the toast anyway after this long.
 */
const ANNOUNCE_FALLBACK_MS = 1000;

export function ExitReportList({ reports }: { reports: PendingExitReport[] }) {
  const router = useRouter();

  // Deliberately not cleared on unmount: deciding the last report removes this list,
  // and the fallback is what still announces it (the toast lives outside the page).
  const pending = useRef<{ message: string; fallback: ReturnType<typeof setTimeout> } | null>(null);

  const announce = useCallback(() => {
    const current = pending.current;
    if (!current) return;
    pending.current = null;
    clearTimeout(current.fallback);
    toast({ variant: "success", title: current.message });
  }, []);

  // The item shows "Confirmed. / Rejected. Updating…" until the refresh lands.
  const onDecided = useCallback(
    (report: PendingExitReport, decision: PendingDecision) => {
      const kind = report.kind === "RESIGNATION" ? "resignation" : "removal";
      const message =
        decision === "accept"
          ? `Confirmed the ${kind} of ${personName(report)}.`
          : `Rejected the exit report for ${personName(report)}.`;
      // A decision still waiting for its focus move is announced now, not dropped.
      announce();
      pending.current = {
        message,
        fallback: setTimeout(announce, ANNOUNCE_FALLBACK_MS),
      };
      startTransition(() => {
        router.refresh();
      });
    },
    [router, announce],
  );

  // The dialog focuses what this returns as it closes; the toast follows.
  const focusAfterDecision = useCallback(() => {
    setTimeout(announce, 0);
    return document.getElementById(REQUESTS_HEADING_ID);
  }, [announce]);

  return (
    <ul className="divide-y text-sm" aria-label="Reported exits">
      {reports.map((report) => (
        <PendingExitReportItem
          key={`${report.membershipId}-${report.reportedAt}`}
          report={report}
          canDecide
          layout="row"
          onDecided={onDecided}
          focusAfterDecision={focusAfterDecision}
        />
      ))}
    </ul>
  );
}
