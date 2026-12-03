import { PageContainer } from "~/components/layout/PageContainer";
import { Skeleton } from "~/components/ui/skeleton";
import {
  ListRowsSkeleton,
  LoadingRegion,
  PageHeaderSkeleton,
} from "~/components/ui/page-skeleton";

/** Shown at once on navigation to /reports while the server loads pending jobs. */
export default function ReportsLoading() {
  return (
    <PageContainer width="wide">
      <LoadingRegion label="Loading reports" className="space-y-6">
        <PageHeaderSkeleton />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className={i > 1 ? "hidden h-20 lg:block" : "h-20"} />
          ))}
        </div>
        <div className="flex flex-col gap-6 xl:flex-row">
          {[0, 1].map((i) => (
            <div key={i} className="min-w-0 flex-1 rounded-md border">
              <div className="border-b p-3">
                <Skeleton className="h-4 w-32" />
              </div>
              <ListRowsSkeleton rows={5} />
            </div>
          ))}
        </div>
      </LoadingRegion>
    </PageContainer>
  );
}
