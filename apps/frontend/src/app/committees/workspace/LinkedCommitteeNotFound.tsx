"use client";
import React, { useEffect, useState } from "react";
import { SearchX } from "lucide-react";

import { StatusPanel } from "~/components/ui/status-panel";

const TITLE = "Committee not found";
/**
 * The same words for every cause: saying which one it is would tell a Leader
 * which committees exist outside their areas.
 */
const EXPLANATION =
  "This committee isn't in the current term, or you don't have access to it.";

/** `above`: a strip over the list or the map's summary. `alone`: fills an empty detail pane. */
export function LinkedCommitteeNotFound({
  placement,
}: {
  placement: "above" | "alone";
}) {
  return placement === "above" ? (
    <StatusPanel
      size="section"
      title={TITLE}
      className="max-w-none shrink-0 border-b bg-muted/50 px-3 py-3 text-left"
    >
      {EXPLANATION}
    </StatusPanel>
  ) : (
    <StatusPanel size="section" icon={SearchX} title={TITLE} className="my-auto">
      {EXPLANATION} Choose another from the list.
    </StatusPanel>
  );
}

const ANNOUNCE_DELAY_MS = 150;

/**
 * Screen readers announce changes inside a status, not one that arrives with
 * its text, and the message is usually part of the first render. So this is
 * always rendered, and its text comes a moment later.
 */
export function LinkedCommitteeAnnouncer({ notFound }: { notFound: boolean }) {
  const [announced, setAnnounced] = useState(false);
  useEffect(() => {
    if (!notFound) {
      setAnnounced(false);
      return;
    }
    const timer = window.setTimeout(() => setAnnounced(true), ANNOUNCE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [notFound]);
  return (
    <p role="status" className="sr-only">
      {announced ? `${TITLE}. ${EXPLANATION}` : ""}
    </p>
  );
}
