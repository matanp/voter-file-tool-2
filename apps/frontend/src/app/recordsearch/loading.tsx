import { Skeleton } from "~/components/ui/skeleton";
import { ListRowsSkeleton, LoadingRegion } from "~/components/ui/page-skeleton";

/** Shown at once on navigation to /recordsearch: the search band, then the results area. */
export default function RecordSearchLoading() {
  return (
    <LoadingRegion label="Loading voter search" className="w-full">
      <div className="flex flex-col items-center gap-3 border-b bg-surface-subtle px-4 py-4">
        <Skeleton className="h-5 w-24" />
        <div className="flex w-full max-w-[520px] flex-col gap-3 rounded-md border bg-white p-4 sm:flex-row sm:items-end">
          <Skeleton className="h-9 flex-1" />
          <Skeleton className="h-9 flex-1" />
          <Skeleton className="h-9 w-20" />
        </div>
        <Skeleton className="h-3 w-28" />
      </div>
      <div className="mx-auto max-w-6xl p-4">
        <ListRowsSkeleton rows={6} />
      </div>
    </LoadingRegion>
  );
}
