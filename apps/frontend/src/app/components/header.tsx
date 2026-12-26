"use client";
import { PrivilegeLevel } from "@prisma/client";
import { useContext, useState, type ReactNode } from "react";
import { ProgressLink } from "~/components/ui/route-progress";
import {
  AdminNavItemStatus,
  useAdminNavStatus,
} from "~/components/admin/AdminNavItemStatus";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { Menu } from "lucide-react";
import { Button } from "~/components/ui/button";
import { SignInButton } from "~/components/ui/signInButton";
import {
  ProfileSheet,
  ViewProfileTrigger,
} from "~/components/ui/manageProfile";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "~/components/ui/sheet";
import { cn, hasPrivilegeFor } from "~/lib/utils";
import { ReportStatusMenu } from "~/components/reports/ReportStatusMenu";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { adminSidebarGroups } from "~/config/adminNav";
import { PRODUCT_NAME } from "~/lib/branding";
import { navItems as extensionNavItems } from "@voter-file-tool/extensions/nav";

type HeaderProps = {
  /** Rendered in the top-left slot; the layout passes the DB badge here. */
  dbBadge?: ReactNode;
};

type NavItem = {
  href: string;
  label: string;
  isActive: (pathname: string) => boolean;
};

const REPORT_PATH_PREFIXES = [
  "/reports",
  "/committee-reports",
  "/committee-roster-reports",
  "/voter-list-reports",
  "/petitions",
  "/sign-in-sheet-reports",
  "/weight-summary-reports",
  "/vacancy-reports",
  "/changes-reports",
  "/petition-outcomes-reports",
];

const NAV_ITEMS: NavItem[] = [
  {
    href: "/recordsearch",
    label: "Voters",
    isActive: (p) => p.startsWith("/recordsearch"),
  },
  {
    href: "/committees",
    label: "Committees",
    isActive: (p) => p.startsWith("/committees"),
  },
  {
    href: "/reports",
    label: "Reports",
    isActive: (p) =>
      REPORT_PATH_PREFIXES.some((prefix) => p.startsWith(prefix)),
  },
];

const ADMIN_NAV_ITEM: NavItem = {
  href: "/admin",
  label: "Admin",
  isActive: (p) => p.startsWith("/admin"),
};

const EXTENSION_NAV_ITEMS: NavItem[] = extensionNavItems.map(
  ({ href, label }) => ({
    href,
    label,
    isActive: (p) => p === href || p.startsWith(`${href}/`),
  }),
);

const MENU_ROW_STYLE =
  "flex min-h-11 w-full items-center rounded-md px-3 text-left text-base font-medium";
const MENU_ROW_INACTIVE =
  "text-muted-foreground hover:bg-muted hover:text-foreground";

/**
 * The main nav: quiet text links with an underline on the active one (from md), or the phone
 * menu's full-width rows, which close the menu when picked.
 */
const MainNav: React.FC<{
  items: NavItem[];
  activeItem: NavItem | undefined;
  variant: "bar" | "menu";
  className?: string;
}> = ({ items, activeItem, variant, className }) => (
  <nav aria-label="Main" className={className}>
    {items.map((item) => {
      const active = item === activeItem;
      const link = (
        <ProgressLink
          key={item.href}
          href={item.href}
          aria-current={active ? "page" : undefined}
          className={
            variant === "menu"
              ? cn(
                  MENU_ROW_STYLE,
                  active ? "bg-muted text-foreground" : MENU_ROW_INACTIVE,
                )
              : cn(
                  "flex h-[var(--app-bar-height)] items-center border-b-2 px-1 text-sm font-medium transition-colors",
                  active
                    ? "border-foreground text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )
          }
        >
          {item.label}
        </ProgressLink>
      );
      return variant === "bar" ? (
        link
      ) : (
        <SheetClose asChild key={item.href}>
          {link}
        </SheetClose>
      );
    })}
  </nav>
);

/**
 * The Admin section links, for the phone menu (the Admin sidebar is desktop-only).
 * It mounts each time the menu opens, which is when the counts load.
 */
const AdminMenuLinks: React.FC<{ activeHref: string | undefined }> = ({
  activeHref,
}) => {
  const status = useAdminNavStatus();
  return (
    <nav aria-label="Admin" className="border-t p-2">
      {adminSidebarGroups.map((group) => (
        <div key={group.id} className="pb-1">
          <p className="px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {group.label}
          </p>
          {group.items
            .filter((item) => item.enabled)
            .map((item) => {
              const active = item.href === activeHref;
              return (
                <SheetClose asChild key={item.id}>
                  <ProgressLink
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      MENU_ROW_STYLE,
                      "justify-between gap-2",
                      active ? "bg-muted text-foreground" : MENU_ROW_INACTIVE,
                    )}
                  >
                    {item.label}
                    <AdminNavItemStatus item={item} status={status} />
                  </ProgressLink>
                </SheetClose>
              );
            })}
        </div>
      ))}
    </nav>
  );
};

function initials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]![0]!;
  const last = parts.length > 1 ? parts[parts.length - 1]![0]! : "";
  return (first + last).toUpperCase();
}

const Header: React.FC<HeaderProps> = ({ dbBadge }) => {
  const pathname = usePathname() ?? "";
  const { actingPrivilege } = useContext(GlobalContext);
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const showAdmin = hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Admin);
  const navItems = [
    ...NAV_ITEMS,
    ...(showAdmin ? [ADMIN_NAV_ITEM] : []),
    ...EXTENSION_NAV_ITEMS,
  ];
  // The longest matching extension item wins, because its href can sit under another extension
  // item or under one of the app's looser prefixes, Admin sections included.
  const activeExtensionItem = EXTENSION_NAV_ITEMS.filter((item) =>
    item.isActive(pathname),
  ).sort((a, b) => b.href.length - a.href.length)[0];
  const activeItem =
    activeExtensionItem ?? navItems.find((item) => item.isActive(pathname));
  // The phone menu marks one row: a matching extension item, then a matching Admin section (it's
  // more specific than the main item, and "Pending review" lives under /committees), then the
  // main item.
  const activeAdminHref =
    showAdmin && !activeExtensionItem
      ? adminSidebarGroups
          .flatMap((group) => group.items)
          .find((item) => item.enabled && pathname.startsWith(item.href))?.href
      : undefined;

  return (
    <div className="h-[var(--app-bar-height)] border-b bg-white">
      <div className="flex h-full items-center gap-6 px-4">
        <ProgressLink
          href="/"
          className="flex shrink-0 items-center gap-2 text-sm font-semibold text-foreground"
        >
          <span
            aria-hidden="true"
            className="grid h-6 w-6 place-items-center rounded-md bg-primary text-[11px] font-bold text-primary-foreground"
          >
            OS
          </span>
          {/* Phones need its room for the report status, so it stays hidden
              there: nothing moves when a status appears. */}
          <span className={cn(userId && "max-md:sr-only")}>{PRODUCT_NAME}</span>
        </ProgressLink>

        <MainNav
          items={navItems}
          activeItem={activeItem}
          variant="bar"
          className="hidden h-full md:flex md:items-center md:gap-5"
        />

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {userId && <ReportStatusMenu key={userId} userId={userId} />}
          {dbBadge && <span className="hidden md:inline-flex">{dbBadge}</span>}
          {session ? (
            <ProfileSheet
              session={session}
              open={profileOpen}
              onOpenChange={setProfileOpen}
              trigger={
                <ViewProfileTrigger
                  aria-label="Profile"
                  title={session.user?.name ?? "Profile"}
                  // A 44px hit area around a 32px circle; the circle takes the hover and focus styles.
                  className="group grid h-11 w-11 place-items-center rounded-full text-foreground focus-visible:outline-none"
                >
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-muted text-xs font-semibold transition-colors group-hover:bg-slate-200 group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2">
                    {initials(session.user?.name)}
                  </span>
                </ViewProfileTrigger>
              }
            />
          ) : (
            <SignInButton />
          )}

          {/* Below md: one menu for the main nav and, for Admins, the Admin sections. */}
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-11 w-11 md:hidden"
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <SheetContent
              side="top"
              className="max-h-[100dvh] overflow-y-auto p-0 md:hidden"
            >
              <div className="flex items-center gap-2 border-b px-4 py-3 pr-12">
                <SheetTitle className="text-sm">Menu</SheetTitle>
                {dbBadge}
                <SheetDescription className="sr-only">
                  Go to another page
                </SheetDescription>
              </div>
              <MainNav
                items={navItems}
                activeItem={activeAdminHref ? undefined : activeItem}
                variant="menu"
                className="flex flex-col p-2"
              />
              {showAdmin && <AdminMenuLinks activeHref={activeAdminHref} />}
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </div>
  );
};

export default Header;
