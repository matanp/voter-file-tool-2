"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import {
  AdminNavItemStatus,
  useAdminNavStatus,
} from "~/components/admin/AdminNavItemStatus";
import { ProgressLink } from "~/components/ui/route-progress";
import { StatusBadge } from "~/components/ui/status-badge";
import { adminSidebarConfig, adminSidebarGroups } from "~/config/adminNav";
import { cn } from "~/lib/utils";

const ROW =
  "flex h-8 items-center justify-between gap-2 rounded-r-md border-l-2 px-2.5 text-sm font-medium";

function SidebarLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <ProgressLink
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        ROW,
        "transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active
          ? "border-primary bg-primary/10 text-foreground"
          : "border-transparent hover:bg-muted",
      )}
    >
      {children}
    </ProgressLink>
  );
}

export function AdminSidebar() {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const status = useAdminNavStatus();

  // Eager prefetch admin routes when sidebar mounts so navigation feels instant.
  // Only /admin routes: router.prefetch() is a full prefetch that Next reuses for
  // up to 5 minutes, so prefetching an outside queue like /committees/requests
  // would run its queries on every visit and could show a stale queue.
  useEffect(() => {
    for (const item of adminSidebarConfig) {
      if (
        item.enabled &&
        item.prefetch !== false &&
        item.href.startsWith("/admin/")
      ) {
        router.prefetch(item.href);
      }
    }
  }, [router]);

  // Desktop only. On phones, the app bar's menu lists the Admin sections.
  return (
    <aside className="hidden w-64 shrink-0 border-r bg-muted/30 md:block">
      <nav
        aria-label="Admin"
        className="sticky top-0 max-h-dvh space-y-2 overflow-y-auto p-3"
      >
        <SidebarLink href="/admin" active={pathname === "/admin"}>
          Admin home
        </SidebarLink>
        {adminSidebarGroups.map((group) => (
          <div key={group.id}>
            <h3 className="px-3 text-[11px] font-semibold uppercase leading-5 tracking-wide text-muted-foreground">
              {group.label}
            </h3>
            {group.items.map((item) =>
              item.enabled ? (
                <SidebarLink
                  key={item.id}
                  href={item.href}
                  active={pathname.startsWith(item.href)}
                >
                  <span className="truncate">{item.label}</span>
                  <AdminNavItemStatus item={item} status={status} />
                </SidebarLink>
              ) : (
                <span
                  key={item.id}
                  className={cn(
                    ROW,
                    "cursor-not-allowed border-transparent text-muted-foreground",
                  )}
                >
                  {item.label}
                  <StatusBadge>Coming soon</StatusBadge>
                </span>
              ),
            )}
          </div>
        ))}
      </nav>
    </aside>
  );
}
