"use client";
import { useSyncExternalStore } from "react";

/** Tailwind `md`: `ListDetailLayout` splits here; below it list and detail alternate. */
export const DESKTOP_MEDIA_QUERY = "(min-width: 768px)";

/** Tailwind `lg`, for a `ListDetailLayout` with `splitAt="lg"`. */
export const WIDE_DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";

function mediaQueryStore(query: string) {
  return {
    subscribe: (onChange: () => void) => {
      if (typeof window === "undefined" || !window.matchMedia)
        return () => undefined;
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    getSnapshot: () => {
      // Environments without matchMedia (jsdom) behave as desktop.
      if (typeof window === "undefined" || !window.matchMedia) return true;
      return window.matchMedia(query).matches;
    },
  };
}

const STORES = {
  md: mediaQueryStore(DESKTOP_MEDIA_QUERY),
  lg: mediaQueryStore(WIDE_DESKTOP_MEDIA_QUERY),
};

/**
 * True at `md` (or the given breakpoint) and up. Server render assumes desktop;
 * layout itself is CSS-driven.
 */
export function useIsDesktop(breakpoint: keyof typeof STORES = "md"): boolean {
  const store = STORES[breakpoint];
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => true);
}
