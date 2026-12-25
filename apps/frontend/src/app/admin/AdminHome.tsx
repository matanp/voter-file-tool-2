import { Suspense, type ReactNode } from "react";
import { AdminNavItemStatus } from "~/components/admin/AdminNavItemStatus";
import { PageHeader } from "~/components/layout/PageHeader";
import { ProgressLink } from "~/components/ui/route-progress";
import {
  EmptyNote,
  LINK_ROW,
  RowChevron,
  RowList,
  Section,
} from "~/components/ui/section-list";
import { adminSidebarConfig, adminSidebarGroups } from "~/config/adminNav";
import { countMissingCommittees } from "~/lib/committees/countMissingCommittees";
import { formatInstantDateForDisplay, formatInstantDateTime } from "~/lib/dateUtils";
import { cn } from "~/lib/utils";
import { INVITES_HREF } from "./users/areaLink";
import { RefreshWhenRestored } from "./RefreshWhenRestored";
import type { AdminHome as AdminHomeData } from "./loadAdminHome";

const REVIEW_QUEUES = adminSidebarConfig.flatMap(
  ({ label, href, countKey }) => (countKey ? [{ label, href, countKey }] : []),
);

/** A linked count: amber when something is open. A null count is one that couldn't be read. */
function CountCard({
  href,
  label,
  count,
  detail,
}: {
  href: string;
  label: string;
  count: number | null;
  detail: ReactNode;
}) {
  const open = count !== null && count > 0;
  return (
    <li>
      <ProgressLink
        href={href}
        className={cn(
          "block h-full rounded-md border px-3 py-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          open
            ? "border-warning-fg/20 bg-warning-bg text-warning-fg hover:border-warning-fg/50"
            : "bg-white hover:bg-slate-50",
        )}
      >
        <span className="block text-sm font-medium">{label}</span>{" "}
        <span className="block text-2xl font-semibold tabular-nums leading-8">
          {count === null ? "–" : count.toLocaleString()}
        </span>{" "}
        <span
          className={cn("block text-xs", !open && "text-muted-foreground")}
        >
          {detail}
        </span>
      </ProgressLink>
    </li>
  );
}

const MISSING_COMMITTEES = {
  href: "/admin/terms",
  label: "Missing committees",
};

export async function MissingCommitteesCard({ termId }: { termId: string }) {
  const count = await countMissingCommittees(termId).catch((error: unknown) => {
    console.error("Failed to count missing committees:", error);
    return null;
  });
  return (
    <CountCard
      {...MISSING_COMMITTEES}
      count={count}
      detail={
        count === null
          ? "Couldn't check"
          : count === 0
            ? "Every district has one"
            : "to create"
      }
    />
  );
}

function invitesDetail({ open, expired }: AdminHomeData["invites"]): string {
  const parts = [
    open > 0 && `${open.toLocaleString()} waiting`,
    expired > 0 && `${expired.toLocaleString()} expired`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "None unused";
}

function NeedsAttention({ term, status, invites }: AdminHomeData) {
  return (
    <Section id="admin-needs-attention" title="Needs attention">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {REVIEW_QUEUES.map(({ label, href, countKey }) => {
          const count = status.counts[countKey];
          return (
            count !== undefined && (
              <CountCard
                key={href}
                href={href}
                label={label}
                count={count}
                detail={count === 0 ? "All clear" : "open"}
              />
            )
          );
        })}
        {term && (
          <Suspense
            fallback={
              <CountCard
                {...MISSING_COMMITTEES}
                count={null}
                detail="Checking…"
              />
            }
          >
            <MissingCommitteesCard termId={term.id} />
          </Suspense>
        )}
        <CountCard
          href={INVITES_HREF}
          label="Unused invites"
          count={invites.open + invites.expired}
          detail={invitesDetail(invites)}
        />
      </ul>
    </Section>
  );
}

function RecentActivity({ recentAudit }: AdminHomeData) {
  return (
    <Section
      id="admin-recent-activity"
      title="Recent activity"
      link={{ href: "/admin/audit", label: "View all", srLabel: "activity" }}
    >
      {recentAudit.length === 0 ? (
        <EmptyNote>No changes recorded yet.</EmptyNote>
      ) : (
        <RowList>
          {recentAudit.map((entry) => (
            <li key={entry.id}>
              <ProgressLink href={entry.href} className={LINK_ROW}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{entry.summary}</span>{" "}
                  <span className="block truncate text-xs text-muted-foreground">
                    {entry.who} · {formatInstantDateTime(entry.timestamp)}
                  </span>
                </span>
                <RowChevron />
              </ProgressLink>
            </li>
          ))}
        </RowList>
      )}
    </Section>
  );
}

function AllSections({ status }: AdminHomeData) {
  return (
    <div className="mt-6 grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
      {adminSidebarGroups.map((group) => (
        <Section
          key={group.id}
          id={`admin-section-${group.id}`}
          title={group.label}
          className="mb-6"
        >
          <RowList>
            {group.items
              .filter((item) => item.enabled)
              .map((item) => (
                <li key={item.id}>
                  <ProgressLink href={item.href} className={LINK_ROW}>
                    <span className="min-w-0 flex-1 truncate">
                      {item.label}
                    </span>
                    <AdminNavItemStatus item={item} status={status} />
                    <RowChevron />
                  </ProgressLink>
                </li>
              ))}
          </RowList>
        </Section>
      ))}
    </div>
  );
}

function importStat(what: string, importedAt: string | undefined): string {
  return importedAt
    ? `${what} imported ${formatInstantDateForDisplay(importedAt)}`
    : `${what}: no import recorded`;
}

/** The Admin landing page: what is waiting, what changed lately, and every section. */
export function AdminHome({
  home,
  renderedAt,
}: {
  home: AdminHomeData;
  /** `Date.now()` at the server render; see `RefreshWhenRestored`. */
  renderedAt: number;
}) {
  const { term, status } = home;
  return (
    <>
      <RefreshWhenRestored renderedAt={renderedAt} />
      <PageHeader
        variant="compact"
        title="Admin"
        stats={[
          term ? (
            `${term.label} term`
          ) : (
            <ProgressLink
              href="/admin/terms"
              className="font-medium text-warning-fg underline underline-offset-2"
            >
              No active term: start one
            </ProgressLink>
          ),
          importStat("Voter file", status.lastImported.voterImport),
          importStat("LTED crosswalk", status.lastImported.ltedCrosswalk),
        ]}
      />
      <div className="max-w-6xl px-4 pb-4">
        <NeedsAttention {...home} />
        <RecentActivity {...home} />
        <AllSections {...home} />
      </div>
    </>
  );
}
