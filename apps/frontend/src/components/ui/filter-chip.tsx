"use client";
import * as React from "react";

import { cn } from "~/lib/utils";

export interface FilterChipProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick"> {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  /** Trailing count, e.g. how many rows the filter would show. */
  count?: number;
}

/**
 * A toggle chip for a quick filter (`aria-pressed`). Dark when on. For a
 * one-of-several choice (All / Mine / Failed), give each chip
 * `pressed={value === key}`.
 *
 * ```tsx
 * <ChipGroup aria-label="Quick filters">
 *   <FilterChip pressed={onlyOpen} onPressedChange={setOnlyOpen}>Open seats</FilterChip>
 * </ChipGroup>
 * ```
 */
export function FilterChip({
  pressed,
  onPressedChange,
  className,
  type = "button",
  count,
  children,
  ...props
}: FilterChipProps) {
  return (
    <button
      type={type}
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        "rounded-full border px-2 py-0.5",
        pressed
          ? "border-slate-900 bg-slate-900 text-white"
          : "text-slate-600 hover:bg-slate-50",
        className,
      )}
      {...props}
    >
      {children}
      {count !== undefined && (
        <span className="ml-1 tabular-nums opacity-70">{count}</span>
      )}
    </button>
  );
}

/**
 * A wrapping row of `FilterChip`s at chip text size. Give it an `aria-label`
 * to expose the chips as a named group.
 */
export function ChipGroup({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role={
        (props["aria-label"] ?? props["aria-labelledby"]) ? "group" : undefined
      }
      className={cn("flex flex-wrap gap-1 text-xs", className)}
      {...props}
    />
  );
}
