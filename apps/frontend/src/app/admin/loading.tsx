import { PageSkeleton } from "~/components/ui/page-skeleton";

/**
 * Loading skeleton for admin route transitions. Shown immediately when navigating
 * between admin pages while the Server Component fetches data.
 */
export default function AdminLoading() {
  return <PageSkeleton label="Loading admin page" />;
}
