"use client";
import * as React from "react";
import { MoreHorizontal, type LucideIcon } from "lucide-react";

import { Button, type ButtonProps } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { cn } from "~/lib/utils";

export type RowActionMenuItem = {
  key: string;
  label: string;
  icon?: LucideIcon;
  /** Red, and set apart from the items above it by a separator. */
  destructive?: boolean;
  /** Makes the item a link, e.g. to a file to download. */
  href?: string;
  /**
   * `onSelect` puts focus somewhere itself, so the closing menu doesn't take
   * it back to the trigger.
   */
  movesFocus?: boolean;
  /**
   * Gets the trigger, the place to return focus to: the menu item is gone by
   * the time a drawer or dialog it opens closes.
   */
  onSelect: (trigger: HTMLButtonElement | null) => void;
};

export interface RowActionMenuProps
  extends Omit<ButtonProps, "children" | "onSelect" | "aria-label"> {
  /** Accessible name for the "⋯" trigger, e.g. "Actions for seat 2". */
  label: string;
  items: readonly RowActionMenuItem[];
}

/**
 * A row's "⋯" menu, in place of a row of inline buttons. Other props (e.g. a
 * `data-*` attribute to find the row's control again) go on the trigger.
 *
 * ```tsx
 * <RowActionMenu label="Actions for seat 2"
 *   items={[{ key: "remove", label: "Remove member", onSelect: (t) => openDrawer("remove", t) }]} />
 * ```
 */
export function RowActionMenu({
  label,
  items,
  ...triggerProps
}: RowActionMenuProps) {
  const trigger = React.useRef<HTMLButtonElement>(null);
  const focusMoved = React.useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="icon"
          aria-label={label}
          {...triggerProps}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (focusMoved.current) event.preventDefault();
          focusMoved.current = false;
        }}
      >
        {items.map((item, index) => {
          const Icon = item.icon;
          const content = (
            <>
              {Icon && (
                <Icon
                  className={cn(
                    "mr-2 h-4 w-4",
                    !item.destructive && "text-muted-foreground",
                  )}
                  aria-hidden
                />
              )}
              {item.label}
            </>
          );
          return (
            <React.Fragment key={item.key}>
              {item.destructive && index > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                asChild={item.href !== undefined}
                // Hover moves focus in this menu, so `focus:` covers both.
                className={cn(
                  item.destructive &&
                    "text-danger-fg focus:bg-danger-bg focus:text-danger-fg",
                )}
                onSelect={() => {
                  focusMoved.current = item.movesFocus ?? false;
                  item.onSelect(trigger.current);
                }}
              >
                {item.href !== undefined ? (
                  <a href={item.href}>{content}</a>
                ) : (
                  content
                )}
              </DropdownMenuItem>
            </React.Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
