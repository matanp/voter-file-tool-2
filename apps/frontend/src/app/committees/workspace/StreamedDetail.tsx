"use client";
/**
 * Renders a part of the detail pane that needs the loaded detail. On the first
 * view the detail is still streaming in with the page: this suspends on it, so
 * that part arrives as server-rendered HTML instead of after hydration, and
 * shows its loading state until then.
 *
 * Wrap only what needs the detail. A suspended boundary isn't interactive until
 * the detail lands, so the Back button and tab strip stay outside.
 */
import React, { Suspense, use } from "react";

import type { CommitteeDetailState, PendingSeed } from "./useCommitteeDetail";

export type StreamedDetailProps = {
  detail: CommitteeDetailState;
  /** From `useCommitteeDetail`; null once there is nothing to wait for. */
  pendingSeed: PendingSeed;
  children: (detail: CommitteeDetailState) => React.ReactNode;
};

export function StreamedDetail(props: StreamedDetailProps) {
  return (
    <Suspense fallback={props.children(props.detail)}>
      <Resolved {...props} />
    </Suspense>
  );
}

function Resolved({ detail, pendingSeed, children }: StreamedDetailProps) {
  const seeded = pendingSeed !== null ? use(pendingSeed) : null;
  return children(
    seeded ? { status: "ready", detail: seeded, refreshing: false } : detail,
  );
}
