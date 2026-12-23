"use client";
import { useCallback, useEffect, useMemo } from "react";

import { useApiQuery } from "~/hooks/useApiQuery";
import {
  boundaryFileUrl,
  parseBoundaryFile,
  type BoundaryFile,
} from "~/lib/boundaries/boundaryFile";

export type LoadedBoundaries =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; file: BoundaryFile };

/** Loads the term's boundary file the first time `fileName` is set. A published file never changes. */
export function useBoundaryFile(fileName: string | null): {
  boundaries: LoadedBoundaries;
  retry: () => void;
} {
  const { data, error, refetch } = useApiQuery(boundaryFileUrl(fileName ?? ""), {
    // Read only on mount, so the effect below does the loading.
    enabled: false,
    parseResponse: parseBoundaryFile,
  });
  const load = useCallback(() => {
    void refetch().catch(() => undefined);
  }, [refetch]);
  const needed = fileName !== null && data === null;
  useEffect(() => {
    if (needed) load();
  }, [needed, load]);

  const boundaries = useMemo<LoadedBoundaries>(() => {
    if (error !== null) return { status: "error" };
    if (data === null) return { status: "loading" };
    return { status: "ready", file: data };
  }, [data, error]);
  return { boundaries, retry: load };
}
