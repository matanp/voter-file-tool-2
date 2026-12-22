import * as React from "react";

import { cn } from "~/lib/utils";

/**
 * One dot per slot, filled for the first `filled`: a glanceable fill state such
 * as seats taken. Decorative (`aria-hidden`): pair it with a `Ratio` or other
 * text that says the same thing.
 */
export function ProgressDots({
  filled,
  total,
  className,
}: {
  filled: number;
  total: number;
  className?: string;
}) {
  return (
    <span className={cn("flex shrink-0 gap-0.5", className)} aria-hidden>
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={`h-2 w-2 rounded-full ${
            i < filled ? "bg-emerald-500" : "border border-slate-400"
          }`}
        />
      ))}
    </span>
  );
}

/**
 * "x/y" in tabular figures, e.g. `<Ratio value={3} total={4} srLabel="seats filled" />`.
 * `srLabel` is read after the numbers; `muted` greys it out (nothing left to do).
 */
export function Ratio({
  value,
  total,
  srLabel,
  muted = false,
  className,
}: {
  value: number;
  total: number;
  srLabel?: string;
  muted?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "shrink-0 tabular-nums",
        muted ? "text-slate-400" : "text-slate-700",
        className,
      )}
    >
      {value}/{total}
      {srLabel && <span className="sr-only"> {srLabel}</span>}
    </span>
  );
}
