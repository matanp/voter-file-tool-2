import { PageContainer } from "~/components/layout/PageContainer";
import { PageHeader } from "~/components/layout/PageHeader";
import { Skeleton } from "~/components/ui/skeleton";
import { LoadingRegion } from "~/components/ui/page-skeleton";
import { cn } from "~/lib/utils";

// Varying widths so the rows read as a list rather than as stripes.
const TITLE_WIDTHS = ["w-2/5", "w-1/2", "w-1/3", "w-3/5", "w-2/5", "w-1/2"];

/** One text line, as tall as the `ReportRow` line it stands for. */
function Line({ className, bar }: { className?: string; bar: string }) {
  return (
    <div className={cn("flex h-5 items-center", className)}>
      <Skeleton className={bar} />
    </div>
  );
}

function RowSkeleton({ titleWidth }: { titleWidth: string }) {
  return (
    // Keep the minimum heights the same as ReportRow's, or the list jumps when it loads.
    <li className="flex min-h-[4.6875rem] items-center gap-3 border-b border-slate-100 px-4 py-1.5 last:border-b-0 md:min-h-[3.5625rem] lg:min-h-[2.5625rem]">
      <Skeleton className="h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1 md:flex md:items-center md:gap-4">
        <div className="min-w-0 md:flex-1">
          <Line bar={cn("h-3.5", titleWidth)} />
          <Line className="mt-0.5 lg:hidden" bar="h-2.5 w-24" />
        </div>
        <Line className="hidden w-44 shrink-0 lg:flex" bar="h-2.5 w-24" />
        <Line className="shrink-0 md:w-36 md:justify-end" bar="h-2.5 w-28" />
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Skeleton className="h-7 w-7 md:w-28" />
        <div className="grid w-7 place-items-center">
          <Skeleton className="h-1.5 w-4" />
        </div>
      </div>
    </li>
  );
}

/** Shown at once on navigation to /reports while the server loads the list. */
export default function ReportsLoading() {
  return (
    <PageContainer>
      <LoadingRegion
        label="Loading reports"
        className="overflow-hidden rounded-md border bg-card"
      >
        <PageHeader
          variant="compact"
          title="Reports"
          stats={[
            // A span, because the stat line is a <p>, which can't hold Skeleton's div.
            <span
              key="stats"
              className="inline-block h-2.5 w-20 animate-pulse rounded-md bg-slate-200"
            />,
          ]}
          actions={<Skeleton className="h-8 w-[8.5rem]" />}
        />
        <div className="flex gap-1 border-b px-4 py-2">
          <Skeleton className="h-[1.375rem] w-8 rounded-full" />
          <Skeleton className="h-[1.375rem] w-[2.875rem] rounded-full" />
          <Skeleton className="h-[1.375rem] w-[3.3125rem] rounded-full" />
        </div>
        <ul>
          {Array.from({ length: 10 }, (_, i) => (
            <RowSkeleton
              key={i}
              titleWidth={TITLE_WIDTHS[i % TITLE_WIDTHS.length]!}
            />
          ))}
        </ul>
      </LoadingRegion>
    </PageContainer>
  );
}
