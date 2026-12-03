import Link from "next/link";
import { ChevronRight, Clock, Download, KeyRound } from "lucide-react";
import { JobStatus } from "@prisma/client";

import { cn } from "~/lib/utils";
import { StatusBadge } from "~/components/ui/status-badge";
import { StatusPanel } from "~/components/ui/status-panel";
import { ProgressDots, Ratio } from "~/components/ui/progress-dots";
import { buildWorkspaceHref } from "~/app/committees/workspace/workspaceUrlState";
import {
  formatTownName,
  openSeats,
} from "~/app/committees/workspace/gridModel";
import { CommitteeEmptyScope } from "~/app/committees/workspace/CommitteeEmptyScope";
import type { Jurisdiction } from "~/app/api/lib/committeeValidation";
import type { ReviewQueueCounts } from "~/app/api/lib/reviewQueueCounts";
import type { EdRollup } from "~/lib/validations/committee";
import { ActingAdminOnly } from "./ActingAdminOnly";
import { VoterQuickSearch } from "./VoterQuickSearch";
import { HOME_TIME_ZONE } from "./greeting";
import type {
  HomeCommittees,
  HomeReport,
  HomeSummary,
} from "./loadHomeSummary";

const ROW = "flex min-h-10 items-center gap-3 px-3 py-2 text-sm";
const LINK_ROW = cn(
  ROW,
  "hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
);

function workspaceHref(patch: Parameters<typeof buildWorkspaceHref>[2]) {
  return buildWorkspaceHref("/committees", new URLSearchParams(), patch);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** "Rochester LD 17", "Gates" (whole town), joined with commas. */
export function jurisdictionLabel(jurisdictions: Jurisdiction[]): string {
  return jurisdictions
    .map(
      (j) =>
        `${formatTownName(j.cityTown)}${j.legDistrict !== null ? ` LD ${j.legDistrict}` : ""}`,
    )
    .join(", ");
}

function Section({
  id,
  title,
  link,
  children,
}: {
  id: string;
  title: string;
  /** `srLabel` finishes the link's name for screen readers, e.g. "View all" + "committees". */
  link?: { href: string; label: string; srLabel?: string };
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-6">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <h2 id={id} className="text-sm font-semibold text-foreground">
          {title}
        </h2>
        {link && (
          <Link
            href={link.href}
            className="inline-flex items-center gap-0.5 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {link.label}
            {link.srLabel && <span className="sr-only"> {link.srLabel}</span>}
            <ChevronRight className="h-3 w-3" aria-hidden />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function RowList({ children }: { children: React.ReactNode }) {
  return (
    <ul className="divide-y overflow-hidden rounded-md border bg-white">
      {children}
    </ul>
  );
}

function PendingChip({ count }: { count: number }) {
  return (
    <StatusBadge
      tone="warning"
      icon={<Clock className="h-3 w-3" aria-hidden />}
      count={count}
    >
      pending
    </StatusBadge>
  );
}

function CommitteeRow({
  rollup,
  showTown,
}: {
  rollup: EdRollup;
  showTown: boolean;
}) {
  const open = openSeats(rollup);
  return (
    <li>
      <Link
        href={workspaceHref({ committee: rollup.committeeListId })}
        className={LINK_ROW}
      >
        <span
          className={cn(
            "min-w-0 shrink truncate font-medium",
            showTown ? "w-44" : "w-20",
          )}
        >
          <span className={showTown ? undefined : "sr-only"}>
            {formatTownName(rollup.cityTown)}{" "}
          </span>
          ED {rollup.electionDistrict}
          {showTown && (
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              LD {rollup.legDistrict}
            </span>
          )}
        </span>
        <ProgressDots filled={rollup.filled} total={rollup.totalSeats} />
        <Ratio
          value={rollup.filled}
          total={rollup.totalSeats}
          srLabel="seats filled"
          muted={open <= 0}
          className="w-8 text-xs"
        />
        <span className="flex flex-1 justify-end">
          {rollup.pendingCount > 0 && (
            <PendingChip count={rollup.pendingCount} />
          )}
        </span>
      </Link>
    </li>
  );
}

function StatLine({
  committees,
  countywide,
}: {
  committees: HomeCommittees;
  countywide: boolean;
}) {
  const { summary, jurisdictions, firstPending } = committees;
  // A Leader with no assignments gets the empty panel below instead.
  if (!countywide && summary.edCount === 0) return null;
  const scope = countywide
    ? "Countywide"
    : jurisdictionLabel(jurisdictions ?? []);
  // Admins review everything pending in one queue; a Leader opens the ED with the most.
  const pendingHref = countywide
    ? "/committees/requests"
    : firstPending
      ? workspaceHref({
          committee: firstPending.committeeListId,
          tab: "pending",
        })
      : null;
  const pendingLink = summary.pendingCount > 0 && pendingHref && (
    <>
      {" · "}
      <Link
        href={pendingHref}
        className="whitespace-nowrap rounded font-medium text-warning-fg underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {summary.pendingCount.toLocaleString()} pending
      </Link>
    </>
  );
  const parts = [
    scope,
    plural(summary.edCount, "committee"),
    plural(summary.vacant, "open seat"),
  ].filter(Boolean);
  return (
    <p className="mt-0.5 text-sm text-muted-foreground">
      {parts.join(" · ")}
      {/* The countywide link opens the Admin review queue: hide it while acting below Admin. */}
      {countywide ? (
        <ActingAdminOnly>{pendingLink}</ActingAdminOnly>
      ) : (
        pendingLink
      )}
    </p>
  );
}

function NeedsAttention({ queues }: { queues: ReviewQueueCounts }) {
  const rows = [
    {
      // Same label and count as the Admin sidebar entry.
      label: "Pending review",
      href: "/committees/requests",
      count: queues.pendingReview,
    },
    {
      label: "Eligibility flags",
      href: "/admin/eligibility-flags",
      count: queues.eligibilityFlags,
    },
    {
      label: "Upload discrepancies",
      href: "/admin/discrepancies",
      count: queues.discrepancies,
    },
  ];
  const open = rows.filter((row) => row.count > 0);
  return (
    <ActingAdminOnly>
      <Section id="home-needs-attention" title="Needs attention">
        {open.length === 0 ? (
          <p className="rounded-md border bg-white px-3 py-3 text-sm text-muted-foreground">
            All clear: nothing waiting for review.
          </p>
        ) : (
          <RowList>
            {open.map((row) => (
              <li key={row.href}>
                <Link href={row.href} className={LINK_ROW}>
                  <span className="min-w-0 flex-1 truncate">{row.label}</span>
                  <StatusBadge tone="warning" count={row.count}>
                    <span className="sr-only">open</span>
                  </StatusBadge>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                </Link>
              </li>
            ))}
          </RowList>
        )}
      </Section>
    </ActingAdminOnly>
  );
}

function CommitteesSection({
  committees,
  countywide,
}: {
  committees: HomeCommittees;
  countywide: boolean;
}) {
  const title = countywide ? "Most open seats" : "My committees";
  if (committees.summary.edCount === 0) {
    return (
      <Section id="home-committees" title={title}>
        <div className="rounded-md border bg-white">
          <CommitteeEmptyScope
            termLabel={committees.termLabel}
            size="section"
          />
        </div>
      </Section>
    );
  }
  // A Leader in one town knows it; a countywide list or a multi-town Leader needs it.
  const towns = new Set(committees.top.map((r) => r.cityTown));
  const showTown = countywide || towns.size > 1;
  return (
    <Section
      id="home-committees"
      title={title}
      link={{ href: "/committees", label: "View all", srLabel: "committees" }}
    >
      <RowList>
        {committees.top.map((rollup) => (
          <CommitteeRow
            key={rollup.committeeListId}
            rollup={rollup}
            showTown={showTown}
          />
        ))}
      </RowList>
    </Section>
  );
}

const reportDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: HOME_TIME_ZONE,
});

function ReportStatus({ report }: { report: HomeReport }) {
  if (report.status === JobStatus.FAILED) {
    return <StatusBadge tone="danger">Failed</StatusBadge>;
  }
  if (report.status === JobStatus.COMPLETED) {
    return <StatusBadge tone="success">Ready</StatusBadge>;
  }
  return <StatusBadge tone="info">Generating</StatusBadge>;
}

function ReportRow({ report }: { report: HomeReport }) {
  const content = (
    <>
      <span className="min-w-0 flex-1 truncate">{report.title}</span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {reportDate.format(report.requestedAt)}
      </span>
      <ReportStatus report={report} />
    </>
  );
  // A ready file opens directly; anything else goes to Reports, where it can be retried or watched.
  if (report.fileUrl) {
    return (
      <li>
        <a
          href={report.fileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={LINK_ROW}
        >
          {content}
          <Download
            className="h-4 w-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <span className="sr-only">(opens the file in a new tab)</span>
        </a>
      </li>
    );
  }
  return (
    <li>
      <Link href="/reports" className={LINK_ROW}>
        {content}
        <ChevronRight
          className="h-4 w-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </Link>
    </li>
  );
}

function ReportsSection({ reports }: { reports: HomeReport[] }) {
  return (
    <Section
      id="home-reports"
      title="Recent reports"
      link={{ href: "/reports", label: "Reports" }}
    >
      {reports.length === 0 ? (
        <p className="rounded-md border bg-white px-3 py-3 text-sm text-muted-foreground">
          No reports yet.{" "}
          <Link
            href="/reports"
            className="font-medium text-foreground underline underline-offset-2"
          >
            Generate one
          </Link>
          .
        </p>
      ) : (
        <RowList>
          {reports.map((report) => (
            <ReportRow key={report.id} report={report} />
          ))}
        </RowList>
      )}
    </Section>
  );
}

/**
 * The signed-in home: who and where I am, a voter search, and the few things
 * worth opening today. Server-rendered from `loadHomeSummary`.
 */
export function HomeToday({
  greeting,
  summary,
}: {
  greeting: string;
  summary: HomeSummary;
}) {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6 sm:py-8">
      <h1 className="text-lg font-semibold text-foreground">{greeting}</h1>
      {summary.kind === "committees" && summary.committees && (
        <StatLine
          committees={summary.committees}
          countywide={summary.countywide}
        />
      )}

      <div className="mt-4">
        <VoterQuickSearch />
      </div>

      {summary.kind === "basic" ? (
        <>
          <section className="mt-6 rounded-md border bg-white">
            <StatusPanel
              size="section"
              icon={KeyRound}
              title="No committee access yet"
              headingLevel="h2"
            >
              Committee rosters and reports are for Leaders and Admins. If you
              were invited, open the link in your invite email; otherwise ask an
              Admin for access.
            </StatusPanel>
          </section>
          {summary.reports.length > 0 && (
            <ReportsSection reports={summary.reports} />
          )}
        </>
      ) : (
        <>
          {summary.reviewQueues && (
            <NeedsAttention queues={summary.reviewQueues} />
          )}
          {summary.committees ? (
            <CommitteesSection
              committees={summary.committees}
              countywide={summary.countywide}
            />
          ) : (
            <section className="mt-6 rounded-md border bg-white">
              <StatusPanel
                size="section"
                title="No active term"
                headingLevel="h2"
              >
                Committees appear here once an Admin starts a term.
              </StatusPanel>
            </section>
          )}
          <ReportsSection reports={summary.reports} />
        </>
      )}
    </div>
  );
}
