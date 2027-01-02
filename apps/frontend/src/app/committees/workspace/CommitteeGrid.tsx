"use client";
import React from "react";
import { AlertTriangle, Clock } from "lucide-react";
import { hasLegDistrict } from "@voter-file-tool/shared-validators";

import type { EdRollup } from "~/lib/validations/committee";
import { GroupedList, ListRow } from "~/components/ui/grouped-list";
import { ProgressDots, Ratio } from "~/components/ui/progress-dots";
import { StatusBadge } from "~/components/ui/status-badge";
import {
  formatTownName,
  openSeats,
  type CommitteeTownGroup,
} from "./gridModel";

export type CommitteeGridProps = {
  groups: CommitteeTownGroup[];
  selectedCommitteeId: number | null;
  onSelectCommittee: (committeeListId: number) => void;
};

/**
 * Committees grouped by town in collapsible sections. Rows are native buttons
 * (keyboard-selectable); status is spelled out in text, not color alone.
 * Plain DOM, no virtualization (plan §6).
 */
export function CommitteeGrid({
  groups,
  selectedCommitteeId,
  onSelectCommittee,
}: CommitteeGridProps) {
  return (
    <GroupedList
      idPrefix="committee-grid"
      groups={groups.map((group) => ({
        key: group.town,
        label: formatTownName(group.town),
        meta: (
          <>
            {group.summary.edCount} EDs · {group.summary.vacant} open
            {group.summary.pendingCount > 0 &&
              ` · ${group.summary.pendingCount} pending`}
          </>
        ),
        items: group.rollups,
        multipleLegDistricts: group.multipleLegDistricts,
      }))}
      getItemKey={(rollup) => rollup.committeeListId}
      renderItem={(rollup, group) => (
        <CommitteeGridRow
          rollup={rollup}
          showLegDistrict={group.multipleLegDistricts}
          selected={rollup.committeeListId === selectedCommitteeId}
          onSelect={onSelectCommittee}
        />
      )}
    />
  );
}

function CommitteeGridRow({
  rollup,
  showLegDistrict,
  selected,
  onSelect,
}: {
  rollup: EdRollup;
  showLegDistrict: boolean;
  selected: boolean;
  onSelect: (committeeListId: number) => void;
}) {
  const open = openSeats(rollup);
  const missingWeight = rollup.missingWeightSeatNumbers.length;
  return (
    <ListRow
      onClick={() => onSelect(rollup.committeeListId)}
      selected={selected}
      data-committee-id={rollup.committeeListId}
      meta={
        <>
          {rollup.pendingCount > 0 && (
            <StatusBadge
              tone="warning"
              className="gap-0.5 px-1.5 py-0"
              title={`${rollup.pendingCount} pending`}
              icon={<Clock className="h-3 w-3" aria-hidden />}
              count={rollup.pendingCount}
            >
              <span className="sr-only"> pending</span>
            </StatusBadge>
          )}
          {missingWeight > 0 && (
            <span title="Missing weight" className="inline-flex">
              <AlertTriangle className="h-3.5 w-3.5 text-warning-solid" aria-hidden />
              <span className="sr-only">Missing weight</span>
            </span>
          )}
          {rollup.unassignedCount > 0 && (
            <span
              className="rounded border px-1 text-[10px] text-slate-500"
              title="Unassigned members"
            >
              +{rollup.unassignedCount}
              <span className="sr-only"> unassigned</span>
            </span>
          )}
        </>
      }
    >
      <span className="w-20 shrink-0 font-medium">
        <span className="sr-only">{formatTownName(rollup.cityTown)} </span>
        ED {rollup.electionDistrict}
        {showLegDistrict && hasLegDistrict(rollup) && (
          <span className="ml-1 text-xs font-normal text-slate-500">
            LD {rollup.legDistrict}
          </span>
        )}
      </span>
      <ProgressDots filled={rollup.filled} total={rollup.totalSeats} />
      <Ratio
        value={rollup.filled}
        total={rollup.totalSeats}
        srLabel="seats filled"
        muted={!open}
      />
    </ListRow>
  );
}
