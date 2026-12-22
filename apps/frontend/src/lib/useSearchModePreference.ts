import { useCallback, useEffect, useState } from "react";

export type SearchMode = "simple" | "advanced";

export const SEARCH_MODE_STORAGE_KEY = "recordSearch.mode";

/** The mode this browser last used, or null when storage is empty, invalid, or blocked. */
const readStoredMode = (): SearchMode | null => {
  try {
    const stored = window.localStorage.getItem(SEARCH_MODE_STORAGE_KEY);
    return stored === "simple" || stored === "advanced" ? stored : null;
  } catch {
    return null;
  }
};

/**
 * The Record Search mode this browser last used. `ready` stays false until storage
 * has been read, so the form is not shown until that mode is known. A new
 * browser, or one where storage is blocked, is simple. `override` (read once, on
 * mount) opens in that mode instead without saving it, e.g. for a deep link.
 * `readyWithOverride` makes it ready on the first render; only for a component
 * that is never rendered on the server, which would show the form differently.
 */
export const useSearchModePreference = (
  override?: SearchMode,
  { readyWithOverride = false } = {},
) => {
  const startReady = readyWithOverride && override !== undefined;
  const [mode, setModeState] = useState<SearchMode>(
    startReady ? override : "simple",
  );
  const [ready, setReady] = useState(startReady);
  const [initialOverride] = useState(override);

  useEffect(() => {
    const stored = initialOverride ?? readStoredMode();
    if (stored) setModeState(stored);
    setReady(true);
  }, [initialOverride]);

  const setMode = useCallback((next: SearchMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(SEARCH_MODE_STORAGE_KEY, next);
    } catch {
      // Storage unavailable (private mode, blocked site data): keep in-memory only.
    }
  }, []);

  return { mode, setMode, ready };
};
