"use client";
import React, { useEffect, useRef } from "react";

import { Button } from "~/components/ui/button";
import {
  Tabs,
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "~/components/ui/tabs";
import type { CommitteeActionHandler } from "./committeeAction";
import { COMMITTEE_TABS } from "./tabs/registry";
import { StreamedDetail } from "./StreamedDetail";
import type { TabLink } from "./tabLink";
import type { CommitteeDetailState, PendingSeed } from "./useCommitteeDetail";
import {
  WORKSPACE_TABS,
  isWorkspaceTab,
  type WorkspaceTab,
} from "./workspaceUrlState";

/**
 * Tabs that format instants in the viewer's time zone. The server doesn't know
 * it, so rendering them there could show the wrong day and fail hydration; they
 * wait for the client.
 */
const VIEWER_TIME_ZONE_TABS: readonly WorkspaceTab[] = ["pending", "history"];

export type CommitteeTabsProps = {
  committeeId: number;
  detail: CommitteeDetailState;
  /** The detail still streaming in with the page, if any. */
  pendingSeed?: PendingSeed;
  tab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  /** The URL that opens this committee on `tab`. */
  tabHref: (tab: WorkspaceTab) => string;
  /** Sticky content above the tab strip: the context header and summary. */
  header: (tabLink: TabLink) => React.ReactNode;
  /** Retry after a failed load. */
  onRetry: () => void;
  /** Passed to the tab as `onRefresh`. */
  onRefresh: () => void;
  /** Passed to the tab as `onAction` (opens the action drawer). */
  onAction: CommitteeActionHandler;
};

/**
 * The detail tabs (Radix: `tablist`/`tab`/`tabpanel`, arrow keys move between
 * tabs). It is also the detail pane's scroll container: the header and tab
 * strip stay pinned while the panel scrolls (plan §10). Only the active
 * panel mounts. Tab components come from `tabs/registry.ts` and receive
 * `CommitteeTabProps` once the detail has loaded; loading and failed states
 * are handled here, once, for every tab.
 */
export function CommitteeTabs({
  committeeId,
  detail,
  pendingSeed = null,
  tab,
  onTabChange,
  tabHref,
  header,
  onRetry,
  onRefresh,
  onAction,
}: CommitteeTabsProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const selectedTabRef = useRef<HTMLButtonElement>(null);
  const linkedTab = useRef<WorkspaceTab | null>(null);

  // Following a link usually removes it with its panel, so focus moves to the
  // tab it opened, shown from the top. The new panel can't take focus yet: Radix
  // unhides it only after this effect has run.
  const showLinkedTab = () => {
    linkedTab.current = null;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    selectedTabRef.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (linkedTab.current === tab) showLinkedTab();
  }, [tab]);

  const tabLink: TabLink = (to) => ({
    href: tabHref(to),
    prefetch: false,
    onNavigate: (e) => {
      e.preventDefault();
      if (to === tab) {
        showLinkedTab();
        return;
      }
      linkedTab.current = to;
      onTabChange(to);
    },
  });

  return (
    <Tabs
      ref={scrollRef}
      value={tab}
      onValueChange={(v) => {
        if (isWorkspaceTab(v)) onTabChange(v);
      }}
      className="min-h-0 min-w-0 flex-1 overflow-y-auto"
    >
      <div className="sticky top-0 z-10 border-b bg-white dark:bg-slate-950">
        {header(tabLink)}
        <UnderlineTabsList aria-label="Committee sections">
          {WORKSPACE_TABS.map((t) => (
            <UnderlineTabsTrigger
              key={t}
              ref={t === tab ? selectedTabRef : undefined}
              value={t}
            >
              {COMMITTEE_TABS[t].label}
            </UnderlineTabsTrigger>
          ))}
        </UnderlineTabsList>
      </div>
      {WORKSPACE_TABS.map((t) => {
        const { Component } = COMMITTEE_TABS[t];
        return (
          <TabsContent key={t} value={t} className="m-0 min-w-0">
            <StreamedDetail
              detail={detail}
              pendingSeed={VIEWER_TIME_ZONE_TABS.includes(t) ? null : pendingSeed}
            >
              {(loaded) =>
                loaded.status === "ready" ? (
                  <Component
                    committeeId={committeeId}
                    detail={loaded.detail}
                    onRefresh={onRefresh}
                    onAction={onAction}
                    tabLink={tabLink}
                  />
                ) : (
                  <DetailStatus detail={loaded} onRetry={onRetry} />
                )
              }
            </StreamedDetail>
          </TabsContent>
        );
      })}
    </Tabs>
  );
}

function DetailStatus({
  detail,
  onRetry,
}: {
  detail: CommitteeDetailState;
  onRetry: () => void;
}) {
  if (detail.status === "error") {
    return (
      <div role="alert" className="space-y-2 p-4 text-sm">
        <p className="text-red-700 dark:text-red-400">
          Could not load this committee: {detail.error}
        </p>
        <Button size="sm" variant="outline" onClick={onRetry}>
          Retry
        </Button>
      </div>
    );
  }
  return (
    <p role="status" className="p-4 text-sm text-slate-500">
      Loading committee details…
    </p>
  );
}
