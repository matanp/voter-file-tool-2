import { useCallback, useEffect, useState } from "react";

import { loadBoundaryFile, type BoundaryFile } from "~/lib/boundaries/boundaryFile";

export type BoundaryFileState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; file: BoundaryFile };

/** Keyed by file name; a published file never changes, so leaving the page and returning reuses it. */
const loaded = new Map<string, BoundaryFile>();

/** After this a stalled request counts as failed, so the user can retry. */
export const BOUNDARY_FILE_TIMEOUT_MS = 20_000;

/** Loads nothing, and stays `loading`, while `fileName` is null. */
export function useBoundaryFile(fileName: string | null): {
  boundaries: BoundaryFileState;
  retry: () => void;
} {
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [, setLoadedName] = useState<string | null>(null);
  const file = fileName === null ? undefined : loaded.get(fileName);

  useEffect(() => {
    setFailed(null);
    if (fileName === null || loaded.has(fileName)) return;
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

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return {
    boundaries: file
      ? { status: "ready", file }
      : { status: failed !== null && failed === fileName ? "error" : "loading" },
    retry,
  };
}
