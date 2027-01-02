import { legDistrictLabel } from "@voter-file-tool/shared-validators";
import { areaKey } from "~/lib/boundaries/boundaryFile";
import type { AreaCoverage, CoverageArea } from "~/lib/committees/leaderCoverage";
import type { EdRollup } from "~/lib/validations/committee";
import { formatTownName, groupRollupsByTown, openSeats } from "../gridModel";
import type { MapZoom } from "./CommitteeMap";
import type { LeaderCoverage } from "./useLeaderCoverage";

export type TownTableCounts = {
  committees: number;
  /** Committees with no seat filled. */
  empty: number;
  openSeats: number;
  /** Committees in areas with neither a Leader nor an open invite. Null when any area's coverage is unknown. */
  noLeader: number | null;
};

export type AreaRow = TownTableCounts & { cityTown: string; legDistrict: number };
export type TownRow = TownTableCounts & { cityTown: string; areas: AreaRow[] };

export type TownTableSort = {
  key: Exclude<keyof TownTableCounts, "committees">;
  direction: "ascending" | "descending";
};

export function coverageFor(
  coverage: LeaderCoverage,
  area: { cityTown: string; legDistrict: number },
): AreaCoverage | null {
  if (coverage.status !== "ready") return null;
  return coverage.areas.get(areaKey(area.cityTown, area.legDistrict)) ?? null;
}

/** "Rochester LD 17", or "Greece" where the town has no districts. */
export function areaPlace(area: CoverageArea): string {
  return [formatTownName(area.cityTown), legDistrictLabel(area.legDistrict)]
    .filter(Boolean)
    .join(" ");
}

/** Whether the zoom is on this area's LD. An LD picked without a town is every area with that number. */
export function zoomedToArea(
  zoom: MapZoom,
  area: { cityTown: string; legDistrict: number },
): boolean {
  return (
    zoom.ld === area.legDistrict &&
    (zoom.town === null || zoom.town === area.cityTown)
  );
}

export function sumCounts(rows: TownTableCounts[]): TownTableCounts {
  return rows.reduce<TownTableCounts>(
    (sum, row) => ({
      committees: sum.committees + row.committees,
      empty: sum.empty + row.empty,
      openSeats: sum.openSeats + row.openSeats,
      noLeader:
        sum.noLeader === null || row.noLeader === null
          ? null
          : sum.noLeader + row.noLeader,
    }),
    { committees: 0, empty: 0, openSeats: 0, noLeader: 0 },
  );
}

function areaRow(rollups: EdRollup[], first: EdRollup, coverage: LeaderCoverage): AreaRow {
  const area = { cityTown: first.cityTown, legDistrict: first.legDistrict };
  const state = coverageFor(coverage, area)?.state;
  return {
    ...area,
    committees: rollups.length,
    empty: rollups.filter((r) => r.filled === 0).length,
    openSeats: rollups.reduce((sum, r) => sum + openSeats(r), 0),
    noLeader:
      state === undefined ? null : state === "noLeader" ? rollups.length : 0,
  };
}

export function buildTownRows(
  rollups: EdRollup[],
  coverage: LeaderCoverage,
): TownRow[] {
  return groupRollupsByTown(rollups).map(({ town, rollups: inTown }) => {
    const byDistrict = new Map<number, EdRollup[]>();
    for (const r of inTown) {
      const group = byDistrict.get(r.legDistrict);
      if (group) group.push(r);
      else byDistrict.set(r.legDistrict, [r]);
    }
    const areas = [...byDistrict.values()].flatMap((group) =>
      group[0] ? [areaRow(group, group[0], coverage)] : [],
    );
    return { cityTown: town, areas, ...sumCounts(areas) };
  });
}

/** Unknown counts go last either way. Ties keep the order of `rows`. */
export function sortRows<T extends TownTableCounts>(
  rows: T[],
  { key, direction }: TownTableSort,
): T[] {
  const sign = direction === "ascending" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return sign * (x - y);
  });
}
