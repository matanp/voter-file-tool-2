"use client";
import React from "react";
import { hasLegDistrict } from "@voter-file-tool/shared-validators";

import { ListDetailBackButton } from "~/components/layout/ListDetailLayout";
import { formatTownName } from "./gridModel";

export type CommitteeIdentity = {
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
};

export type CommitteeContextHeaderProps = {
  /** The committee being shown; null while neither the grid row nor the detail has arrived. */
  committee: CommitteeIdentity | null;
  /** Below `md` only: return to the committee list. */
  onBack: () => void;
  /** Receives the `h2` so the pane can move focus to it (it is focusable by script only). */
  headingRef?: React.Ref<HTMLHeadingElement>;
};

/** Selected-committee context: the page's `h2`, plus **Back to committees** below `md`. */
export function CommitteeContextHeader({
  committee,
  onBack,
  headingRef,
}: CommitteeContextHeaderProps) {
  return (
    <div className="min-w-0 px-4 pt-3">
      <ListDetailBackButton onClick={onBack}>
        Back to committees
      </ListDetailBackButton>
      {committee && (
        <>
          <h2
            ref={headingRef}
            data-committee-heading
            tabIndex={-1}
            className="truncate text-xl font-semibold leading-tight focus:outline-none"
          >
            {formatTownName(committee.cityTown)} · ED {committee.electionDistrict}
          </h2>
          {hasLegDistrict(committee) && (
            <p className="text-sm text-slate-500">LD {committee.legDistrict}</p>
          )}
        </>
      )}
    </div>
  );
}
