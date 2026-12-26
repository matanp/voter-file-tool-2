import type { ReviewQueueCounts } from "~/app/api/lib/reviewQueueCounts";

export type AdminNavCountKey = keyof ReviewQueueCounts;

/** The data loads whose last date the Admin nav shows. */
export type AdminImportKey = "voterImport" | "ltedCrosswalk" | "weightedTable";

/** What the Admin nav shows beside its items, as GET /api/admin/nav-status returns it. */
export type AdminNavStatus = {
  /** Open items per review queue; empty when there is no active term. */
  counts: Partial<ReviewQueueCounts>;
  /** ISO time each kind of data was last loaded; a missing key means never recorded. */
  lastImported: Partial<Record<AdminImportKey, string>>;
};

export interface AdminNavItem {
  id: string;
  label: string;
  href: string;
  enabled: boolean;
  /** Set when the nav shows a live count beside this item. */
  countKey?: AdminNavCountKey;
  /** Set when the nav shows the date this data was last loaded. */
  importKey?: AdminImportKey;
  /** False for a page too costly to load ahead of a click, on every Admin visit. */
  prefetch?: false;
}

export interface AdminNavGroup {
  id: string;
  label: string;
  items: AdminNavItem[];
}

export const adminSidebarGroups: AdminNavGroup[] = [
  {
    id: "setup",
    label: "Setup",
    items: [
      {
        id: "city-spellings",
        label: "City Spellings",
        href: "/admin/city-spellings",
        enabled: true,
        // It counts the whole voter file by city.
        prefetch: false,
      },
      {
        id: "terms",
        label: "Committee Terms",
        href: "/admin/terms",
        enabled: true,
      },
      {
        id: "election-config",
        label: "Election Config",
        href: "/admin/election-config",
        enabled: true,
      },
      {
        id: "governance-config",
        label: "Governance Config",
        href: "/admin/governance-config",
        enabled: true,
      },
    ],
  },
  {
    id: "import-data",
    label: "Import Data",
    items: [
      {
        id: "absentee-report",
        label: "Absentee Report",
        href: "/admin/absentee-report",
        enabled: true,
      },
      {
        id: "lted-crosswalk",
        label: "LTED Crosswalk",
        href: "/admin/lted-crosswalk",
        enabled: true,
        importKey: "ltedCrosswalk",
      },
      {
        id: "voter-import",
        label: "Voter Import",
        href: "/admin/voter-import",
        enabled: true,
        importKey: "voterImport",
      },
      {
        id: "weighted-table",
        label: "Weighted Table",
        href: "/admin/weighted-table",
        enabled: true,
        importKey: "weightedTable",
      },
    ],
  },
  {
    id: "review-queues",
    label: "Review Queues",
    items: [
      {
        id: "discrepancies",
        label: "Discrepancies",
        href: "/admin/discrepancies",
        enabled: true,
        countKey: "discrepancies",
      },
      {
        id: "eligibility-flags",
        label: "Eligibility Flags",
        href: "/admin/eligibility-flags",
        enabled: true,
        countKey: "eligibilityFlags",
      },
      {
        // Submissions and Exit Reports awaiting a decision. Lives outside /admin.
        id: "pending-review",
        label: "Pending review",
        href: "/committees/requests",
        enabled: true,
        countKey: "pendingReview",
      },
    ],
  },
  {
    id: "committee-operations",
    label: "Committee Operations",
    items: [
      {
        id: "meetings",
        label: "Meetings",
        href: "/admin/meetings",
        enabled: true,
      },
      {
        id: "petition-outcomes",
        label: "Petition Outcomes",
        href: "/admin/petition-outcomes",
        enabled: true,
      },
    ],
  },
  {
    id: "access-oversight",
    label: "Access & Oversight",
    items: [
      {
        id: "audit",
        label: "Audit Trail",
        href: "/admin/audit",
        enabled: true,
      },
      { id: "users", label: "Users", href: "/admin/users", enabled: true },
    ],
  },
];

/** Flat view of every nav item across all groups, in display order. */
export const adminSidebarConfig: AdminNavItem[] = adminSidebarGroups.flatMap(
  (group) => group.items,
);
