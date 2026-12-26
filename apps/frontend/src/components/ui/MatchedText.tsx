import * as React from "react";

import type { MatchRange } from "~/lib/labelSearch";

/** `text` with the `ranges` a search matched in bold. */
export function MatchedText({
  text,
  ranges,
}: {
  text: string;
  ranges: readonly MatchRange[];
}) {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (end <= at || start >= text.length) continue;
    const from = Math.max(start, at);
    out.push(
      text.slice(at, from),
      <b key={from} className="font-bold">
        {text.slice(from, end)}
      </b>,
    );
    at = end;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}
