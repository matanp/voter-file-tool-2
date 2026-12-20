import { Skeleton } from "~/components/ui/skeleton";
import {
  LoadingRegion,
  PageHeaderSkeleton,
} from "~/components/ui/page-skeleton";

/** Shown at once on navigation to /recordsearch: the header strip, then the name search. */
export default function RecordSearchLoading() {
  return (
    <LoadingRegion label="Loading voter search" className="w-full">
      <div className="border-b px-4 py-2.5">
        <PageHeaderSkeleton />
      </div>
      <div className="grid grid-cols-2 gap-2 border-b px-4 py-3 sm:grid-cols-[14rem_14rem_5rem]">
        <Skeleton className="h-9" />
        <Skeleton className="h-9" />
        <Skeleton className="h-9 max-sm:col-span-2" />
      </div>
    </LoadingRegion>
  );
}
