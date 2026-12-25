"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { StatusBadge } from "~/components/ui/status-badge";
import type { AdminNavItem, AdminNavStatus } from "~/config/adminNav";
import { API_MUTATION_EVENT } from "~/hooks/useApiMutation";
import { useApiQuery } from "~/hooks/useApiQuery";
import { formatInstantDateForDisplay } from "~/lib/dateUtils";

/**
 * The Admin nav's counts and import dates, or null until they load or if the
 * first load fails. They reload on each page change and after each successful
 * change made through `useApiMutation`, because the Admin layout stays mounted
 * while the queues it counts are being worked through.
 */
export function useAdminNavStatus(): AdminNavStatus | null {
  const pathname = usePathname();
  const { data, refetch } = useApiQuery<AdminNavStatus>(
    "/api/admin/nav-status",
  );
  const loadedFor = useRef(pathname);
  useEffect(() => {
    if (loadedFor.current === pathname) return;
    loadedFor.current = pathname;
    void refetch().catch(() => undefined);
  }, [pathname, refetch]);
  useEffect(() => {
    const reload = () => void refetch().catch(() => undefined);
    window.addEventListener(API_MUTATION_EVENT, reload);
    return () => window.removeEventListener(API_MUTATION_EVENT, reload);
  }, [refetch]);
  return data;
}

/** A nav item's open count or last import date; nothing for an item with neither. */
export function AdminNavItemStatus({
  item,
  status,
}: {
  item: AdminNavItem;
  status: AdminNavStatus | null;
}) {
  const count = item.countKey && status?.counts[item.countKey];
  if (count !== undefined) {
    return (
      <StatusBadge tone={count > 0 ? "warning" : "neutral"} count={count}>
        <span className="sr-only">open</span>
      </StatusBadge>
    );
  }
  const importedAt = item.importKey && status?.lastImported[item.importKey];
  if (importedAt) {
    return (
      <span className="shrink-0 text-xs font-normal text-muted-foreground">
        <span className="sr-only">last imported </span>
        {formatInstantDateForDisplay(importedAt)}
      </span>
    );
  }
  return null;
}
