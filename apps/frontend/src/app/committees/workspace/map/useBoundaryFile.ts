import { useCallback, useEffect, useState } from "react";

import { loadBoundaryFile, type BoundaryFile } from "~/lib/boundaries/boundaryFile";

export type BoundaryFileState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; file: BoundaryFile };

/**
 * Keyed by file name; a published file never changes. The map unmounts on the List and during a
 * member search, and would otherwise load again each time it comes back.
 */
const loaded = new Map<string, BoundaryFile>();

/** After this a stalled request counts as failed, so the user can retry. */
export const BOUNDARY_FILE_TIMEOUT_MS = 20_000;

export function useBoundaryFile(fileName: string): {
  boundaries: BoundaryFileState;
  retry: () => void;
} {
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [, setLoadedName] = useState<string | null>(null);
  const file = loaded.get(fileName);

  useEffect(() => {
    if (loaded.has(fileName)) return;
    let stale = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
      setFailed(fileName);
    }, BOUNDARY_FILE_TIMEOUT_MS);
    loadBoundaryFile(fileName, controller.signal).then(
      (result) => {
        loaded.set(fileName, result);
        if (!stale) setLoadedName(fileName);
      },
      () => {
        if (!stale) setFailed(fileName);
      },
    ).finally(() => window.clearTimeout(timer));
    return () => {
      stale = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [fileName, attempt]);

  const retry = useCallback(() => {
    setFailed(null);
    setAttempt((n) => n + 1);
  }, []);
  return {
    boundaries: file
      ? { status: "ready", file }
      : { status: failed === fileName ? "error" : "loading" },
    retry,
  };
}
