"use client";

import * as React from "react";
import { useContext, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { ScopeReportType } from "@voter-file-tool/shared-validators";
import { Button, type ButtonProps } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { ProgressLink } from "~/components/ui/route-progress";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { hasPrivilegeFor } from "~/lib/utils";
import { FULL_PAGE_REPORT_LINKS } from "./reportTypeLinks";
import {
  SCOPE_REPORT_UI,
  SCOPE_REPORT_UI_ORDER,
} from "./scopeReportUiRegistry";

// On the item, not the Link: Slot joins class lists without tailwind-merge.
const ITEM_CLASS = "flex-col items-start gap-0.5";

function ItemText({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <>
      <span className="font-medium">{title}</span>
      {/* Short windows drop the descriptions, so more of the titles fit. */}
      <span className="text-xs text-muted-foreground [@media(max-height:767px)]:hidden">
        {description}
      </span>
    </>
  );
}

/** Whether `el` has content below what's scrolled into view. */
function useMoreBelow(el: HTMLElement | null): boolean {
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!el) return;
    const check = () =>
      setMore(el.scrollHeight - el.clientHeight - el.scrollTop > 4);
    check();
    el.addEventListener("scroll", check, { passive: true });
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", check);
      observer.disconnect();
    };
  }, [el]);
  return more;
}

export interface NewReportMenuProps {
  /** The button's content, e.g. "New report". */
  children: React.ReactNode;
  variant?: ButtonProps["variant"];
  /** The drawer reports to offer. Defaults to all of them. */
  types?: readonly ScopeReportType[];
  /** Also link to the reports that have a page of their own. */
  fullPageLinks?: boolean;
  /** Gets the button too, the place to return focus to. */
  onPick: (type: ScopeReportType, trigger: HTMLButtonElement | null) => void;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
}

/**
 * The report types the acting privilege may start: the drawer ones call
 * `onPick`, the full-page ones link to their form. Visibility follows
 * `actingPrivilege`; the server enforces real access
 * (skills/auth-check-patterns).
 */
export function NewReportMenu({
  children,
  variant,
  types = SCOPE_REPORT_UI_ORDER,
  fullPageLinks = false,
  onPick,
  triggerRef,
}: NewReportMenuProps) {
  const { actingPrivilege } = useContext(GlobalContext);
  const ownRef = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? ownRef;
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const moreBelow = useMoreBelow(content);

  const visibleTypes = types.filter((type) =>
    hasPrivilegeFor(actingPrivilege, SCOPE_REPORT_UI[type].minPrivilege),
  );
  const links = fullPageLinks
    ? FULL_PAGE_REPORT_LINKS.filter((link) =>
        hasPrivilegeFor(actingPrivilege, link.minPrivilege),
      )
    : [];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} size="sm" className="h-8" variant={variant}>
          {children}
          <ChevronDown className="ml-1 h-3.5 w-3.5 opacity-70" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        ref={setContent}
        align="end"
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-72 scroll-pb-8 overflow-y-auto"
      >
        {visibleTypes.map((type) => (
          <DropdownMenuItem
            key={type}
            className={ITEM_CLASS}
            onSelect={() => onPick(type, trigger.current)}
          >
            <ItemText
              title={SCOPE_REPORT_UI[type].gridTitle}
              description={SCOPE_REPORT_UI[type].gridDescription}
            />
          </DropdownMenuItem>
        ))}
        {links.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Admin
            </DropdownMenuLabel>
            {links.map((link) => (
              <DropdownMenuItem key={link.href} asChild className={ITEM_CLASS}>
                <ProgressLink href={link.href}>
                  <ItemText title={link.title} description={link.description} />
                </ProgressLink>
              </DropdownMenuItem>
            ))}
          </>
        )}
        {moreBelow && (
          // Zero height, so showing it doesn't change what there is to scroll.
          <div className="pointer-events-none sticky -bottom-1 h-0" aria-hidden>
            <div className="absolute -inset-x-1 bottom-0 flex items-end justify-center bg-gradient-to-t from-white from-40% to-transparent pb-1 pt-5 text-xs font-medium text-slate-600">
              More
              <ChevronDown className="ml-0.5 h-3.5 w-3.5" />
            </div>
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
