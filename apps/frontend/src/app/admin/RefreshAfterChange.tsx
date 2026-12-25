"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { API_MUTATION_EVENT } from "~/hooks/useApiMutation";

// Module state, so that it outlives the page while the change is made elsewhere.
let changedSinceShown = false;
if (typeof window !== "undefined") {
  window.addEventListener(API_MUTATION_EVENT, () => {
    changedSinceShown = true;
  });
}

/** Reloads the page's server data on opening if something changed since; the Back button shows the page as it was left. */
export function RefreshAfterChange() {
  const router = useRouter();
  useEffect(() => {
    if (!changedSinceShown) return;
    changedSinceShown = false;
    router.refresh();
  }, [router]);
  return null;
}
