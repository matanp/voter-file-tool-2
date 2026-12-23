"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { cn } from "~/lib/utils";

/** What the list pane needs to offer its own "hide list" toggle. */
export type ListPaneControls = {
  /** Props for the list's collapse button (desktop only; hidden below `md`). */
  collapseButtonProps: {
    id: string;
    type: "button";
    onClick: () => void;
    "aria-label": string;
    title: string;
    "aria-expanded": true;
    "aria-controls": string;
  };
};

export interface ListDetailLayoutProps {
  /** Ids derive from this: `${idPrefix}-pane`, `-collapse`, `-expand`. */
  idPrefix: string;
  /** The list pane. A function receives the props for its collapse toggle. */
  list: React.ReactNode | ((controls: ListPaneControls) => React.ReactNode);
  /** The detail pane. */
  detail: React.ReactNode;
  /** Accessible names for the two panes, e.g. "Committee list". */
  listLabel: string;
  detailLabel: string;
  /** Id for the detail `<section>`, so callers can query inside it. */
  detailId?: string;
  /**
   * Below `md` only one pane shows: the detail when true, else the list. The
   * caller drives this (usually from the URL), puts a `ListDetailBackButton`
   * at the top of the detail, and decides where focus goes after it.
   */
  showDetail: boolean;
  /** Collapse and expand button text. Defaults to "Hide list" / "Show list". */
  collapseLabel?: string;
  expandLabel?: string;
  /**
   * Where the two panes sit side by side. `lg` suits pages beside a sidebar,
   * such as Admin, whose `md` width is too narrow for both. Pair it with
   * `useIsDesktop("lg")`.
   */
  splitAt?: "md" | "lg";
  /**
   * `wide` gives the list pane most of the width from `lg` up, e.g. for a map. Default `narrow`.
   * Detail content can adapt to it with `group-data-[list-size=wide]/detail:` classes.
   */
  listSize?: "narrow" | "wide";
}

/** Whole class names, so Tailwind finds them. */
const SPLIT_CLASSES = {
  md: {
    strip: "md:flex",
    listHidden: "md:hidden",
    listShown: "md:flex",
    listSize: {
      narrow: "md:w-[38%] md:min-w-[320px] md:max-w-[460px]",
      wide: "md:w-1/2 lg:w-[62%]",
    },
    detailHidden: "hidden md:flex",
  },
  lg: {
    strip: "lg:flex",
    listHidden: "lg:hidden",
    listShown: "lg:flex",
    listSize: {
      narrow: "lg:w-[38%] lg:min-w-[320px] lg:max-w-[460px]",
      wide: "lg:w-[62%]",
    },
    detailHidden: "hidden lg:flex",
  },
} as const;

/**
 * List on the left and detail on the right from `md` up; below `md`, list or
 * detail (`showDetail`). On desktop the list can be collapsed to a thin
 * "show list" strip, and focus follows the toggle so keyboard users aren't
 * dropped on <body>.
 *
 * Fills its parent: put it in a fixed-height flex column (e.g.
 * `flex h-[calc(100dvh-var(--app-bar-height))] flex-col`, shortened on phones by
 * `--toast-inset` so the panes stay clear of an open toast) under the page
 * header. Each pane should scroll itself (`min-h-0 flex-1 overflow-y-auto`).
 * Pair with `useIsDesktop` when behaviour, not just layout, differs.
 */
export function ListDetailLayout({
  idPrefix,
  list,
  detail,
  listLabel,
  detailLabel,
  detailId,
  showDetail,
  collapseLabel = "Hide list",
  expandLabel = "Show list",
  splitAt = "md",
  listSize = "narrow",
}: ListDetailLayoutProps) {
  const split = SPLIT_CLASSES[splitAt];
  const paneId = `${idPrefix}-pane`;
  const collapseId = `${idPrefix}-collapse`;
  const expandId = `${idPrefix}-expand`;

  const [collapsed, setCollapsed] = useState(false);
  const toggled = useRef(false);
  const toggle = useCallback(() => {
    toggled.current = true;
    setCollapsed((c) => !c);
  }, []);
  useEffect(() => {
    if (!toggled.current) return;
    toggled.current = false;
    document.getElementById(collapsed ? expandId : collapseId)?.focus();
  }, [collapsed, collapseId, expandId]);

  const controls: ListPaneControls = {
    collapseButtonProps: {
      id: collapseId,
      type: "button",
      onClick: toggle,
      "aria-label": collapseLabel,
      title: collapseLabel,
      "aria-expanded": true,
      "aria-controls": paneId,
    },
  };

  return (
    <div className="flex min-h-0 flex-1">
      {collapsed && (
        <div className={cn("hidden shrink-0 border-r", split.strip)}>
          <button
            id={expandId}
            type="button"
            onClick={toggle}
            aria-label={expandLabel}
            aria-expanded={false}
            aria-controls={paneId}
            title={expandLabel}
            className="flex h-full w-12 items-start justify-center pt-3 text-slate-500 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
          >
            <PanelLeftOpen className="h-5 w-5" aria-hidden />
          </button>
        </div>
      )}
      <aside
        id={paneId}
        aria-label={listLabel}
        className={cn(
          showDetail ? "hidden" : "flex",
          collapsed ? split.listHidden : split.listShown,
          "min-h-0 w-full min-w-0 flex-col border-r",
          split.listSize[listSize],
        )}
      >
        {typeof list === "function" ? list(controls) : list}
      </aside>
      <section
        id={detailId}
        aria-label={detailLabel}
        data-list-size={listSize}
        className={cn(
          "group/detail",
          showDetail ? "flex" : split.detailHidden,
          "min-h-0 min-w-0 flex-1 flex-col",
        )}
      >
        {detail}
      </section>
    </div>
  );
}

/**
 * The list pane's collapse toggle, for a filter row: give it
 * `controls.collapseButtonProps`. Desktop only. Give it the layout's `splitAt`.
 */
export function ListCollapseButton({
  splitAt = "md",
  ...props
}: ListPaneControls["collapseButtonProps"] &
  Pick<ListDetailLayoutProps, "splitAt">) {
  return (
    <button
      {...props}
      className={cn(
        "hidden shrink-0 rounded-md border px-2 text-slate-500 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600",
        splitAt === "lg" ? "lg:block" : "md:block",
      )}
    >
      <PanelLeftClose className="h-4 w-4" aria-hidden />
    </button>
  );
}

/**
 * The detail pane's way back to the list below `md` (hidden from `md` up,
 * where both panes show). Put it at the top of the detail; `onClick` should
 * set `showDetail` false and return focus to the row the user came from. Give it
 * the layout's `splitAt`.
 */
export function ListDetailBackButton({
  onClick,
  splitAt = "md",
  children,
}: Pick<ListDetailLayoutProps, "splitAt"> & {
  onClick: () => void;
  /** e.g. "Back to committees". */
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "-ml-1 mb-1 flex items-center rounded text-sm text-slate-600 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-slate-300",
        splitAt === "lg" ? "lg:hidden" : "md:hidden",
      )}
    >
      <ChevronLeft className="h-4 w-4" aria-hidden /> {children}
    </button>
  );
}
