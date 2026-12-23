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
    const controller = new AbortController();
    loadBoundaryFile(fileName, controller.signal).then(
      (result) => {
        loaded.set(fileName, result);
        if (!controller.signal.aborted) setLoadedName(fileName);
      },
      () => {
        if (!controller.signal.aborted) setFailed(fileName);
      },
    );
    return () => controller.abort();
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
