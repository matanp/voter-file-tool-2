import * as React from "react";

import { cn } from "~/lib/utils";
import { Skeleton } from "~/components/ui/skeleton";

/**
 * A loading placeholder that screen readers hear once, as "Loading …", and whose
 * grey shapes they skip.
 */
export function LoadingRegion({
  label,
  className,
  children,
}: {
  /** What is loading, e.g. "Loading reports". */
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden className={className}>
        {children}
      </div>
    </div>
  );
}

/** A compact page title and its one-line stat summary. */
export function PageHeaderSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("space-y-2", className)}>
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-3 w-64 max-w-full" />
    </div>
  );
}

// Varying widths so the rows read as a list rather than as stripes.
const ROW_WIDTHS = ["w-2/5", "w-1/3", "w-1/2", "w-1/4", "w-2/5", "w-1/3"];

/** Dense list rows in the committees workspace shape: a label, a meta line, a trailing chip. */
export function ListRowsSkeleton({
  rows = 6,
  className,
}: {
  rows?: number;
  className?: string;
}) {
  return (
    <ul className={cn("divide-y", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className={cn("h-3.5", ROW_WIDTHS[i % ROW_WIDTHS.length])} />
            <Skeleton className="h-2.5 w-24" />
          </div>
          <Skeleton className="h-4 w-12 rounded-full" />
        </li>
      ))}
    </ul>
  );
}

/** A page-wide placeholder for routes without a shape of their own. */
export function PageSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <LoadingRegion label={label} className="mx-auto w-full max-w-6xl space-y-6 p-4">
      <PageHeaderSkeleton />
      <div className="rounded-md border">
        <ListRowsSkeleton rows={5} />
      </div>
    </LoadingRegion>
  );
}
