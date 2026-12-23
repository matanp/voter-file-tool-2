"use client";
/**
 * Pending tab (plan §7.2): the selected committee's SUBMITTED candidates,
 * oldest first (as `detail.pending` arrives), then its pending Exit Reports
 * (a Leader's report that a member resigned or should be removed).
 *
 * - Acting Admin (`actingPrivilege`, client visibility only): submitter,
 *   notes, eligibility status and warnings, and one-off accept/reject through
 *   the existing `handleRequest` endpoint, plus a link to the bulk queue at
 *   `/committees/requests` (an Admin-only page).
 * - Leaders: their jurisdiction's submissions and Exit Reports read-only. The
 *   detail endpoint decides what they may see; this tab only hides the
 *   controls.
 * - Exit Reports: an Admin confirms one exactly as reported, or rejects it,
 *   inline. Neither needs a meeting.
 * - A replacement (ticket 09) is one item under submissions: the candidate,
 *   with the outgoing member's paired report nested in it. That report isn't
 *   listed again under Reported exits.
 *
 * After a decision, `onRefresh` refetches the detail and (wired in
 * `CommitteeWorkspace`) the grid row, keeping selection, tab and filters.
 */
import React, { useCallback, useContext, useRef, useState } from "react";
import Link from "next/link";
import { PrivilegeLevel } from "@prisma/client";

import { GlobalContext } from "~/components/providers/GlobalContext";
import { hasPrivilegeFor } from "~/lib/utils";
import type {
  PendingExitReport,
  PendingMembership,
} from "~/lib/validations/committee";
import { PendingExitReportItem } from "./pending/PendingExitReportItem";
import {
  PendingSubmissionItem,
  personName,
  type PendingDecision,
} from "./pending/PendingSubmissionItem";
import { openSeats } from "../gridModel";
import { useMeetingOptions } from "../meetings/useMeetingOptions";
import type { CommitteeTabProps } from "./types";

export function PendingTab({ detail, onRefresh, tabLink }: CommitteeTabProps) {
  const { actingPrivilege } = useContext(GlobalContext);
  const canDecide = hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Admin);
  const meetings = useMeetingOptions();
  const [announcement, setAnnouncement] = useState("");
  // Exit Report decisions land focus on the section heading: it outlives the
  // decided item, and isn't the live region (focusing that reads it twice).
  const exitsHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusExitsHeading = useCallback(() => exitsHeadingRef.current, []);

  const onDecided = useCallback(
    (submission: PendingMembership, decision: PendingDecision) => {
      setAnnouncement(
        `${decision === "accept" ? "Accepted" : "Rejected"} ${personName(submission)}.`,
      );
      onRefresh();
    },
    [onRefresh],
  );

  const onExitReportDecided = useCallback(
    (report: PendingExitReport, decision: PendingDecision) => {
      const kind = report.kind === "RESIGNATION" ? "resignation" : "removal";
      setAnnouncement(
        decision === "accept"
          ? `Confirmed the ${kind} of ${personName(report)}.`
          : `Rejected the exit report for ${personName(report)}.`,
      );
      onRefresh();
    },
    [onRefresh],
  );

  const { pending } = detail;
  const openSeatText =
    openSeats(detail.rollup) > 0
      ? `For an open seat in ED ${detail.committee.electionDistrict}`
      : `No open seat in ED ${detail.committee.electionDistrict}`;
  const pairedReportIds = new Set(
    pending.flatMap((s) =>
      s.replacementExitReport ? [s.replacementExitReport.membershipId] : [],
    ),
  );
  const pendingExitReports = detail.pendingExitReports.filter(
    (r) => !pairedReportIds.has(r.membershipId),
  );

  return (
    <div className="space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">Pending</h3>
        {canDecide && (
          <Link href="/committees/requests" className="text-blue-600 underline hover:text-blue-800">
            Review all pending requests
          </Link>
        )}
      </div>
      {!canDecide && pending.length > 0 && (
        <p className="text-slate-600">
          Submissions awaiting Admin review. An Admin accepts or rejects them.
        </p>
      )}
      <p role="status" className="font-medium text-green-700 empty:hidden">
        {announcement}
      </p>
      {pending.length === 0 ? (
        <p className="text-slate-500">No pending submissions for this committee.</p>
      ) : (
        <ul className="space-y-2" aria-label="Pending submissions">
          {pending.map((submission) => (
            <PendingSubmissionItem
              key={submission.membershipId}
              submission={submission}
              openSeatText={openSeatText}
              tabLink={tabLink}
              canDecide={canDecide}
              meetings={meetings}
              onDecided={onDecided}
              onExitReportDecided={onExitReportDecided}
              focusAfterExitDecision={focusExitsHeading}
            />
          ))}
        </ul>
      )}

      <h4 ref={exitsHeadingRef} tabIndex={-1} className="pt-2 font-semibold outline-none">
        Reported exits
      </h4>
      {!canDecide && pendingExitReports.length > 0 && (
        <p className="text-slate-600">
          Resignations and removals reported by Leaders. The member stays on the
          committee until an Admin confirms.
        </p>
      )}
      {pendingExitReports.length === 0 ? (
        <p className="text-slate-500">
          {pairedReportIds.size > 0
            ? "No other reported exits for this committee."
            : "No reported exits for this committee."}
        </p>
      ) : (
        <ul className="space-y-2" aria-label="Reported exits">
          {pendingExitReports.map((report) => (
            <PendingExitReportItem
              key={`${report.membershipId}-${report.reportedAt}`}
              report={report}
              tabLink={tabLink}
              canDecide={canDecide}
              onDecided={onExitReportDecided}
              focusAfterDecision={focusExitsHeading}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
