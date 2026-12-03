"use client";
import * as React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import { cn } from "~/lib/utils";

export type ListGroup<T> = {
  /** Stable key; also the basis of the group's list id. */
  key: string;
  /** Header text, and the section's accessible name. */
  label: string;
  /** Right side of the header, e.g. "38 EDs · 4 open". */
  meta?: React.ReactNode;
  items: readonly T[];
};

/** A group's item type. */
type ItemOf<G extends ListGroup<unknown>> = G["items"][number];

export interface GroupedListProps<G extends ListGroup<unknown>> {
  /** Groups may carry extra fields; `renderItem` gets the group back as given. */
  groups: readonly G[];
  getItemKey: (item: ItemOf<G>) => React.Key;
  /** The row, usually a `ListRow`. Each one renders inside an `<li>`. */
  renderItem: (item: ItemOf<G>, group: G) => React.ReactNode;
  /** Prefix for each group's list id (`${idPrefix}-${key}`), which its header controls. */
  idPrefix: string;
}

/**
 * A long list split under sticky, collapsible group headers (e.g. committees
 * by town). Each group is a labelled `<section>`; its header is a button
 * (`aria-expanded`) that hides or shows the group's `<ul>`. Collapse state is
 * kept here, by group key, and every group starts expanded.
 *
 * ```tsx
 * <GroupedList idPrefix="committee-grid" groups={groups}
 *   getItemKey={(r) => r.id}
 *   renderItem={(r) => <ListRow selected={r.id === selectedId} onClick={…}>…</ListRow>} />
 * ```
 */
export function GroupedList<G extends ListGroup<unknown>>({
  groups,
  getItemKey,
  renderItem,
  idPrefix,
}: GroupedListProps<G>) {
  const [collapsed, setCollapsed] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div>
      {groups.map((group) => {
        const isCollapsed = collapsed.has(group.key);
        const listId = `${idPrefix}-${group.key.replace(/\W+/g, "-")}`;
        return (
          <section key={group.key} aria-label={group.label}>
            <button
              type="button"
              aria-expanded={!isCollapsed}
              aria-controls={listId}
              onClick={() => toggle(group.key)}
              className="sticky top-0 z-10 flex w-full items-center justify-between gap-2 border-b bg-slate-50 px-3 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-600"
            >
              <span className="flex items-center gap-1">
                {isCollapsed ? (
                  <ChevronRight className="h-3 w-3" aria-hidden />
                ) : (
                  <ChevronDown className="h-3 w-3" aria-hidden />
                )}
                {group.label}
              </span>
              {group.meta !== undefined && (
                <span className="font-normal normal-case text-slate-500">
                  {group.meta}
                </span>
              )}
            </button>
            {!isCollapsed && (
              <ul id={listId}>
                {group.items.map((item) => (
                  <li key={getItemKey(item)}>{renderItem(item, group)}</li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

export interface ListRowProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Draws the selection bar and sets `aria-current`. */
  selected?: boolean;
  /** Right-aligned slot: badges, icons, counts. */
  meta?: React.ReactNode;
  /** A chevron after `meta` below `md`, where choosing a row opens its detail. Default true. */
  mobileChevron?: boolean;
}

/**
 * A dense, full-width button row for a list: content on the left, `meta` on
 * the right, a blue bar when selected. Native button, so it is keyboard
 * selectable. Spell status out in text (or `sr-only`), not colour alone.
 */
export const ListRow = React.forwardRef<HTMLButtonElement, ListRowProps>(
  function ListRow(
    {
      selected = false,
      meta,
      mobileChevron = true,
      className,
      children,
      type = "button",
      ...props
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex w-full items-center gap-2 border-b border-slate-100 px-3 py-2 text-left text-sm hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600",
          selected && "bg-blue-50 shadow-[inset_3px_0_0_0_#2563eb]",
          className,
        )}
        {...props}
      >
        {children}
        {(Boolean(meta) || mobileChevron) && (
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {meta}
            {mobileChevron && (
              <ChevronRight
                className="h-4 w-4 text-slate-300 md:hidden"
                aria-hidden
              />
            )}
          </span>
        )}
      </button>
    );
  },
);
