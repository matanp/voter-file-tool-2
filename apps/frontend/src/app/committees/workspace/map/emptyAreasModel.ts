import type { BoundaryFile } from "~/lib/boundaries/boundaryFile";
import type { CoverageArea } from "~/lib/committees/leaderCoverage";
import type { EdRollup } from "~/lib/validations/committee";
import { coverageFor } from "./townTableModel";
import type { LeaderCoverage } from "./useLeaderCoverage";

/** The committees of one town and LD, in `rollups` order. */
export type DistrictGroup = CoverageArea & { committees: EdRollup[] };

/** Two or more empty committees, each reachable from the others through shared borders. */
export type EmptyArea = {
  committees: EdRollup[];
  /** Largest count first. */
  towns: { cityTown: string; count: number }[];
};

export type EmptyAreas = {
  /** Largest first. */
  connected: EmptyArea[];
  /** Empty committees with no empty neighbor. */
  alone: EdRollup[];
  /** Empty committees the boundary file has no shape for under their town, so their neighbors aren't known. */
  unplaced: EdRollup[];
};

/** `legDistrict * 1000 + electionDistrict`, as in the boundary file. */
export function ltedCode({
  legDistrict,
  electionDistrict,
}: Pick<EdRollup, "legDistrict" | "electionDistrict">): number {
  return legDistrict * 1000 + electionDistrict;
}

function countTowns(committees: EdRollup[]): EmptyArea["towns"] {
  const counts = new Map<string, number>();
  for (const { cityTown } of committees) {
    counts.set(cityTown, (counts.get(cityTown) ?? 0) + 1);
  }
  return Array.from(counts, ([cityTown, count]) => ({ cityTown, count })).sort(
    (a, b) => b.count - a.count || a.cityTown.localeCompare(b.cityTown),
  );
}

/** Sorts every empty committee into exactly one of the three groups. */
export function findEmptyAreas(
  rollups: EdRollup[],
  { eds, neighbors }: Pick<BoundaryFile, "eds" | "neighbors">,
): EmptyAreas {
  const empty = new Map<number, EdRollup>();
  const unplaced: EdRollup[] = [];
  for (const rollup of rollups) {
    if (rollup.filled > 0) continue;
    const code = ltedCode(rollup);
    // Towns can share an LTED code, and only one of them has the shape.
    if (eds[code]?.town === rollup.cityTown) empty.set(code, rollup);
    else unplaced.push(rollup);
  }

  const emptyNeighbors = new Map<number, number[]>();
  const link = (from: number, to: number) => {
    const found = emptyNeighbors.get(from);
    if (found) found.push(to);
    else emptyNeighbors.set(from, [to]);
  };
  for (const [a, b] of neighbors) {
    if (!empty.has(a) || !empty.has(b)) continue;
    link(a, b);
    link(b, a);
  }

  const connected: EmptyArea[] = [];
  const alone: EdRollup[] = [];
  const seen = new Set<number>();
  for (const [start, rollup] of empty) {
    if (seen.has(start)) continue;
    if (!emptyNeighbors.has(start)) {
      alone.push(rollup);
      continue;
    }
    const reached = new Set([start]);
    // A Set's iterator also visits what is added while it runs.
    for (const code of reached) {
      seen.add(code);
      for (const next of emptyNeighbors.get(code) ?? []) reached.add(next);
    }
    const committees = [...empty].flatMap(([code, r]) =>
      reached.has(code) ? [r] : [],
    );
    connected.push({ committees, towns: countTowns(committees) });
  }
  connected.sort((a, b) => b.committees.length - a.committees.length);
  return { connected, alone, unplaced };
}

/** Null when the ED isn't in a connected area, e.g. because one of its seats was filled. */
export function emptyAreaWith(
  { connected }: EmptyAreas,
  code: number,
): EmptyArea | null {
  return (
    connected.find((area) => area.committees.some((c) => ltedCode(c) === code)) ??
    null
  );
}

export function groupByDistrict(committees: EdRollup[]): DistrictGroup[] {
  const groups = new Map<string, DistrictGroup>();
  for (const committee of committees) {
    const { cityTown, legDistrict } = committee;
    const key = `${cityTown}|${legDistrict}`;
    const group = groups.get(key);
    if (group) group.committees.push(committee);
    else groups.set(key, { cityTown, legDistrict, committees: [committee] });
  }
  return [...groups.values()];
}

/** Who covers several town and LD pairs, in words. For one pair, `AreaCoverageText` can name the Leader. */
export function coverageSummary(
  coverage: LeaderCoverage,
  areas: CoverageArea[],
): string {
  if (coverage.status === "loading") return "Loading Leaders…";
  if (coverage.status === "error") return "Leaders not loaded";
  const states = areas.map((area) => coverageFor(coverage, area)?.state);
  const total = areas.length;
  const count = (state: (typeof states)[number]) =>
    states.filter((s) => s === state).length;
  const noLeader = count("noLeader");
  const hasLeader = count("hasLeader");
  const invited = count("leaderInvited");
  const unknown = count(undefined);

  const parts: string[] = [];
  if (noLeader === total) parts.push(`No Leader in any of its ${total} areas`);
  else if (noLeader > 0) parts.push(`No Leader in ${noLeader} of ${total} areas`);
  else if (hasLeader === total) parts.push(`A Leader in all ${total} areas`);
  else if (hasLeader > 0) parts.push(`A Leader in ${hasLeader} of ${total} areas`);
  if (invited === total) parts.push(`Leader invited in all ${total} areas`);
  else if (invited > 0) parts.push(`Leader invited in ${invited} of ${total}`);
  if (unknown > 0) parts.push(`Leader not known in ${unknown} of ${total}`);
  return parts.join(" · ");
}
