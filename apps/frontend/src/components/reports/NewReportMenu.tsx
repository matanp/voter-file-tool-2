"use client";

import React, { useContext } from "react";
import Link from "next/link";
import { ChevronDown, Plus } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { hasPrivilegeFor } from "~/lib/utils";
import { NEW_REPORT_LINKS, type NewReportLink } from "./reportTypeLinks";

function ReportLinkItem({ link }: { link: NewReportLink }) {
  return (
    // On the item, not the Link: Slot joins class lists without tailwind-merge.
    <DropdownMenuItem asChild className="flex-col items-start gap-0.5">
      <Link href={link.href}>
        <span className="font-medium">{link.title}</span>
        <span className="text-xs text-muted-foreground">
          {link.description}
        </span>
      </Link>
    </DropdownMenuItem>
  );
}

/**
 * "+ New report": the report types the acting privilege may start, each
 * linking to its form. Visibility follows `actingPrivilege`; each page
 * enforces real access (skills/auth-check-patterns).
 */
export function NewReportMenu() {
  const { actingPrivilege } = useContext(GlobalContext);
  const visible = NEW_REPORT_LINKS.filter((link) =>
    hasPrivilegeFor(actingPrivilege, link.minPrivilege),
  );
  const quick = visible.filter((link) => !link.fullPage);
  const fullPage = visible.filter((link) => link.fullPage);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" className="h-8">
          <Plus className="mr-1 h-4 w-4" aria-hidden />
          New report
          <ChevronDown className="ml-1 h-3.5 w-3.5 opacity-70" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-h-[min(32rem,var(--radix-dropdown-menu-content-available-height))] w-72 overflow-y-auto"
      >
        {quick.map((link) => (
          <ReportLinkItem key={link.href} link={link} />
        ))}
        {fullPage.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Admin
            </DropdownMenuLabel>
            {fullPage.map((link) => (
              <ReportLinkItem key={link.href} link={link} />
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
