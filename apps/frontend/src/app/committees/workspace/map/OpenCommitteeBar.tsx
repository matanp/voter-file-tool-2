"use client";
import React, { useRef } from "react";

import { Button } from "~/components/ui/button";
import type { CoverageArea } from "~/lib/committees/leaderCoverage";
import { formatTownName } from "../gridModel";
import { AreaCoverageLinks } from "./AreaCoverageLinks";
import type { LeaderCoverage } from "./useLeaderCoverage";

/** Above the open committee on the map: who covers its area, and the way back to the towns. */
export function OpenCommitteeBar({
  area,
  coverage,
  onRetryCoverage,
  onClose,
}: {
  /** Null until the committee's row has loaded. */
  area: CoverageArea | null;
  coverage: LeaderCoverage;
  onRetryCoverage: () => void;
  onClose: () => void;
}) {
  const coverageRef = useRef<HTMLParagraphElement>(null);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2 text-sm">
      {area && (
        <p
          ref={coverageRef}
          tabIndex={-1}
          className="min-w-0 break-words focus:outline-none"
        >
          {formatTownName(area.cityTown)} LD {area.legDistrict} ·{" "}
          <AreaCoverageLinks coverage={coverage} area={area} />
        </p>
      )}
      <div className="flex gap-2">
        {coverage.status === "error" && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              // This button goes away while loading; keep focus next to it.
              coverageRef.current?.focus();
              onRetryCoverage();
            }}
          >
            Retry
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          className="hidden md:inline-flex"
          onClick={onClose}
        >
          Close and show towns
        </Button>
      </div>
    </div>
  );
}
