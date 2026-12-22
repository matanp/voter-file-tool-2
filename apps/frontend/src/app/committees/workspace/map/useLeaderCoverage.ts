"use client";
import { useCallback, useEffect, useMemo } from "react";
import { z } from "zod";

import { useApiQuery } from "~/hooks/useApiQuery";
import { areaKey } from "~/lib/boundaries/boundaryFile";
import type {
  AreaCoverage,
  LeaderCoverageResponse,
} from "~/lib/committees/leaderCoverage";

export const LEADER_COVERAGE_URL = "/api/admin/leader-coverage";

const responseSchema: z.ZodType<LeaderCoverageResponse> = z.object({
  termId: z.string(),
  areas: z.array(
    z.object({
      cityTown: z.string(),
      legDistrict: z.number(),
      state: z.enum(["hasLeader", "leaderInvited", "noLeader"]),
      leaders: z.array(z.string()),
      hasOpenInvite: z.boolean(),
    }),
  ),
});

/** An area missing from `areas` is unknown, which isn't the same as having no Leader. */
export type LeaderCoverage =
  | { status: "loading" }
  | { status: "error" }
  /** Keyed by `areaKey(cityTown, legDistrict)`. */
  | { status: "ready"; areas: ReadonlyMap<string, AreaCoverage> };

/** Loads each time `enabled` turns true. Admin only: leave it off for anyone else. */
export function useLeaderCoverage(enabled: boolean): {
  coverage: LeaderCoverage;
  retry: () => void;
} {
  const { data, error, refetch } = useApiQuery(LEADER_COVERAGE_URL, {
    // Read only on mount, so the effect below does the loading.
    enabled: false,
    parseResponse: (raw) => responseSchema.parse(raw),
  });
  const load = useCallback(() => {
    void refetch().catch(() => undefined);
  }, [refetch]);
  useEffect(() => {
    if (enabled) load();
  }, [enabled, load]);

  const coverage = useMemo<LeaderCoverage>(() => {
    if (error !== null) return { status: "error" };
    if (data === null) return { status: "loading" };
    return {
      status: "ready",
      areas: new Map(
        data.areas.map((area) => [
          areaKey(area.cityTown, area.legDistrict),
          area,
        ]),
      ),
    };
  }, [data, error]);
  return { coverage, retry: load };
}
