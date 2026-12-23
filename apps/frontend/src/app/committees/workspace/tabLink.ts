import type { ComponentProps } from "react";
import type Link from "next/link";

import type { WorkspaceTab } from "./workspaceUrlState";

/**
 * Props for a `Link` to another tab of the open committee. A plain click switches the tab in
 * place, because a router navigation would re-run the page and its grid query on the server.
 * The href serves a new tab or a copied link.
 */
export type TabLink = (
  tab: WorkspaceTab,
) => Pick<ComponentProps<typeof Link>, "href" | "prefetch" | "onNavigate">;

export const TAB_LINK_CLASS =
  "rounded text-blue-700 underline hover:text-blue-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-400 dark:hover:text-blue-300";
