"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { API_MUTATION_EVENT } from "~/hooks/useApiMutation";

// Module state, so that it outlives the page while the viewer is elsewhere.
let lastShown: number | null = null;

/**
 * Reloads the page's server data when the Back button brings back the copy Next
 * kept, which it shows without asking the server. `renderedAt` is when the
 * server rendered the page (`Date.now()`): a copy shown before has the same one.
 */
export function RefreshWhenRestored({ renderedAt }: { renderedAt: number }) {
  const router = useRouter();
  useEffect(() => {
    if (renderedAt === lastShown) router.refresh();
    lastShown = renderedAt;
  }, [renderedAt, router]);

  // A change started on another page can finish after this one is open.
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener(API_MUTATION_EVENT, refresh);
    return () => window.removeEventListener(API_MUTATION_EVENT, refresh);
  }, [router]);
  return null;
}
