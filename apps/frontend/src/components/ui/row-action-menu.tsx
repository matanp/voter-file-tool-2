"use client";
import * as React from "react";
import { MoreHorizontal } from "lucide-react";

import { Button, type ButtonProps } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";

export type RowActionMenuItem = {
  key: string;
  label: string;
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
      <DropdownMenuContent align="end">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.key}
            onSelect={() => item.onSelect(trigger.current)}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
