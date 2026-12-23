import React from "react";

import type { CoverageArea } from "~/lib/committees/leaderCoverage";
import { coverageFor } from "./townTableModel";
import type { LeaderCoverage } from "./useLeaderCoverage";

function coverageWords(coverage: LeaderCoverage, area: CoverageArea): string {
  if (coverage.status === "loading") return "Loading Leader…";
  if (coverage.status === "error") return "Leader not loaded";
  const found = coverageFor(coverage, area);
  switch (found?.state) {
    case "hasLeader":
      return `Leader: ${found.leaders.join(", ")}`;
    case "leaderInvited":
      return "Leader invited";
    case "noLeader":
      return "No Leader";
    case undefined:
      return "Leader not known";
  }
}

/** Who covers one area, in words: used by the by-town table and by the open committee. */
export function AreaCoverageText({
  coverage,
  area,
}: {
  coverage: LeaderCoverage;
  area: CoverageArea;
}) {
  return <span>{coverageWords(coverage, area)}</span>;
}
