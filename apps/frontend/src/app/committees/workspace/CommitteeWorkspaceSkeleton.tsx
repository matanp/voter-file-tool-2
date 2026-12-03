import { Skeleton } from "~/components/ui/skeleton";
import {
  ListRowsSkeleton,
  LoadingRegion,
  PageHeaderSkeleton,
} from "~/components/ui/page-skeleton";

/**
 * The workspace's frame while the route or its first data loads: the header strip,
 * the committee list on the left and, from `md` up, the detail pane.
 */
export function CommitteeWorkspaceSkeleton() {
  return (
    <LoadingRegion
      label="Loading committees"
      className="flex h-[calc(100dvh-var(--app-bar-height))] max-sm:h-[calc(100dvh-var(--app-bar-height)-var(--toast-inset,0px))] w-full flex-col overflow-hidden"
    >
      <div className="border-b px-4 py-2.5">
        <PageHeaderSkeleton />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex w-full min-w-0 flex-col border-r md:w-[38%] md:min-w-[320px] md:max-w-[460px]">
          <div className="space-y-2 border-b p-3">
            <Skeleton className="h-9 w-full" />
            <div className="flex gap-2">
              <Skeleton className="h-9 flex-1" />
              <Skeleton className="h-9 w-28" />
            </div>
          </div>
          <div className="border-b bg-muted/40 px-3 py-2">
            <Skeleton className="h-3 w-24" />
          </div>
          <ListRowsSkeleton rows={8} />
        </div>
        <div className="hidden min-w-0 flex-1 flex-col gap-4 p-4 md:flex">
          <PageHeaderSkeleton />
          <div className="flex gap-4 border-b pb-2">
            <Skeleton className="h-4 w-14" />
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-4 w-24" />
          </div>
          <div className="space-y-2">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        </div>
      </div>
    </LoadingRegion>
  );
}
