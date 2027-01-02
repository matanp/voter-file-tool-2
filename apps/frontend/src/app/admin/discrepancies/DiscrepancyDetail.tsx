"use client";

import type { VoterRecord } from "@prisma/client";
import React, { useEffect, useRef } from "react";
import { committeeLabel } from "@voter-file-tool/shared-validators";

import type { DiscrepanciesAndCommittee } from "~/app/api/lib/utils";
import { formatTownName } from "~/app/committees/workspace/gridModel";
import { VoterRecordTable } from "~/app/recordsearch/VoterRecordTable";
import { ListDetailBackButton } from "~/components/layout/ListDetailLayout";
import { DiscrepanciesActionsMenu } from "./DiscrepancyActionsMenu";
import DiscrepancyRecordsTable from "./DiscrepancyTable";
import { DiscrepancyUndoButton } from "./DiscrepancyUndoButton";
import {
  discrepancyFieldLabel,
  type DiscrepancyDecision,
  type DiscrepancyDecisions,
  type EdDiscrepancies,
  type UnmatchedRow,
} from "./discrepancyModel";

type PaneProps = {
  title: string;
  description: string;
  onBack: () => void;
  /** One pane at a time: the list just went away, so move focus to the heading. */
  focusHeadingOnMount: boolean;
};

function DetailPane({
  title,
  description,
  onBack,
  focusHeadingOnMount,
  children,
}: PaneProps & { children: React.ReactNode }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusOnMount = useRef(focusHeadingOnMount);
  useEffect(() => {
    if (focusOnMount.current) headingRef.current?.focus();
  }, []);

  return (
    <>
      <header className="border-b px-4 py-2">
        <ListDetailBackButton splitAt="lg" onClick={onBack}>
          Back to discrepancies
        </ListDetailBackButton>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-base font-semibold focus:outline-none"
        >
          {title}
        </h2>
        <p className="text-xs text-slate-500">{description}</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 md:px-4">
        {children}
      </div>
    </>
  );
}

type CommonProps = Pick<PaneProps, "onBack" | "focusHeadingOnMount">;

/** One ED's voters, each with what disagrees and the accept / reject / undo controls. */
export function EdDiscrepancyDetail({
  ed,
  discrepanciesByVoter,
  decisions,
  onDecide,
  ...pane
}: CommonProps & {
  ed: EdDiscrepancies;
  discrepanciesByVoter: ReadonlyMap<string, DiscrepanciesAndCommittee>;
  decisions: DiscrepancyDecisions;
  /** Null after an undo. */
  onDecide: (VRCNUM: string, decision: DiscrepancyDecision | null) => void;
}) {
  return (
    <DetailPane
      {...pane}
      title={committeeLabel({
        ...ed.committee,
        cityTown: formatTownName(ed.committee.cityTown),
      })}
      description="Uploaded committee values that don't match the saved voter record"
    >
      {/* The shared table's Name column is too wide for a phone, or beside the sidebar. */}
      <div className="max-xl:[&_td]:px-2 max-xl:[&_th:first-child]:w-24 max-xl:[&_th]:px-2 [&_td]:align-top">
        <VoterRecordTable
          records={ed.records}
          fullWidth
          seeMoreDetailsText="Details"
          extraHeaders={["Discrepancies"]}
          extraContent={(record: VoterRecord) => (
            <DiscrepancyCell
              VRCNUM={record.VRCNUM}
              discrepancies={
                discrepanciesByVoter.get(record.VRCNUM)?.discrepancies ?? {}
              }
              decision={decisions[record.VRCNUM]}
              onDecide={(decision) => onDecide(record.VRCNUM, decision)}
            />
          )}
        />
      </div>
    </DetailPane>
  );
}

function DiscrepancyCell({
  VRCNUM,
  discrepancies,
  decision,
  onDecide,
}: {
  VRCNUM: string;
  discrepancies: DiscrepanciesAndCommittee["discrepancies"];
  decision: DiscrepancyDecision | undefined;
  onDecide: (decision: DiscrepancyDecision | null) => void;
}) {
  return (
    <div className="space-y-2">
      <ul className="space-y-1.5">
        {Object.entries(discrepancies).map(([key, value]) => (
          <li key={key} className="break-words">
            <span className="font-semibold">{discrepancyFieldLabel(key)}</span>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
              <dt className="text-slate-500">Uploaded</dt>
              <dd>{value.incoming || "No value"}</dd>
              <dt className="text-slate-500">Saved</dt>
              <dd>{value.existing || "No value"}</dd>
            </dl>
          </li>
        ))}
      </ul>
      {decision ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 [&>button]:ml-0">
          <p
            className={
              decision === "accepted" ? "text-success-fg" : "text-danger-fg"
            }
          >
            {decision === "accepted"
              ? "Accepted, record saved to committee"
              : "Rejected, record not saved to committee"}
          </p>
          <DiscrepancyUndoButton
            VRCNUM={VRCNUM}
            onUndo={() => onDecide(null)}
          />
        </div>
      ) : (
        <DiscrepanciesActionsMenu
          VRCNUM={VRCNUM}
          showAddressOption={discrepancies.Add1 !== undefined}
          address={discrepancies.Add1?.incoming ?? ""}
          onAction={(accept) => onDecide(accept ? "accepted" : "rejected")}
        />
      )}
    </div>
  );
}

/** Uploaded rows whose Voter ID isn't in the voter file. */
export function UnmatchedDetail({
  rows,
  ...pane
}: CommonProps & { rows: readonly UnmatchedRow[] }) {
  return (
    <DetailPane
      {...pane}
      title="No Voter ID in this system"
      description="Uploaded rows whose Voter ID isn't in the voter file"
    >
      <DiscrepancyRecordsTable rows={rows} />
    </DetailPane>
  );
}
