/**
 * Data for the signed-in home page, read with the viewer's actual privilege:
 * a Leader's own jurisdictions, an Admin's whole county. Committee counts come
 * from the same rollups as the committees workspace grid.
 */

import { JobStatus, PrivilegeLevel, ReportType } from "@prisma/client";
import prisma from "~/lib/prisma";
import { failLostReports } from "~/lib/lostReports";
import {
  buildJurisdictionWhere,
  findActiveTerm,
  getUserJurisdictions,
  type Jurisdiction,
} from "~/app/api/lib/committeeValidation";
import { loadCommitteeRollups } from "~/app/api/lib/committeeRollups";
import {
  countReviewQueues,
  type ReviewQueueCounts,
} from "~/app/api/lib/reviewQueueCounts";
import { summarizeEdRollups } from "~/lib/summarizeEdRollups";
import { getPresignedReadUrl } from "~/lib/s3Utils";
import { hasPrivilegeFor } from "~/lib/utils";
import { openSeats } from "~/app/committees/workspace/gridModel";
import type { EdRollup, RosterSummary } from "~/lib/validations/committee";

/** How many committees and reports each list shows. */
export const HOME_COMMITTEE_LIMIT = 5;
export const HOME_REPORT_LIMIT = 3;
/**
 * File links are baked into a server-rendered page that people leave open, so
 * they last longer than the Reports page's on-demand hour.
 */
export const HOME_REPORT_LINK_SECONDS = 12 * 60 * 60;

export type HomeReport = {
  id: string;
  title: string;
  requestedAt: Date;
  status: JobStatus;
  /** A short-lived link to the file, when it is ready. */
  fileUrl: string | null;
};

export type HomeCommittees = {
  termLabel: string;
  /** null for countywide (Admin); otherwise the Leader's jurisdictions, possibly none. */
  jurisdictions: Jurisdiction[] | null;
  summary: RosterSummary;
  /**
   * A Leader's committees, most open seats first, at most `HOME_COMMITTEE_LIMIT`.
   * Empty countywide: a county's top five are just its first empty EDs.
   */
  top: EdRollup[];
  /** The Leader's only committee with pending items; null when several have them, or none. */
  onlyPendingCommitteeId: number | null;
};

export type HomeSummary =
  /** Below Leader: no committee scope. */
  | { kind: "basic"; reports: HomeReport[] }
  | {
      kind: "committees";
      /** Admin and Developer: county scope and the review queues. */
      countywide: boolean;
      /** null when there is no active term. */
      committees: HomeCommittees | null;
      reviewQueues: ReviewQueueCounts | null;
      reports: HomeReport[];
    };

/** Most open seats first, then most pending; ties keep grid order. */
export function rankCommittees(rollups: EdRollup[]): EdRollup[] {
  return rollups
    .map((rollup, index) => ({ rollup, index }))
    .sort(
      (a, b) =>
        openSeats(b.rollup) - openSeats(a.rollup) ||
        b.rollup.pendingCount - a.rollup.pendingCount ||
        a.index - b.index,
    )
    .map(({ rollup }) => rollup);
}

function onlyPendingCommittee(rollups: EdRollup[]): number | null {
  const [first, ...others] = rollups.filter((r) => r.pendingCount > 0);
  return first && others.length === 0 ? first.committeeListId : null;
}

/** Drops a trailing " - Nov 18, 2026" that generated titles carry; the row shows the date. */
export function reportDisplayTitle(title: string | null): string {
  const trimmed = (title ?? "").replace(
    /\s+-\s+[A-Z][a-z]+ \d{1,2}, \d{4}$/,
    "",
  );
  return trimmed === "" ? "Untitled report" : trimmed;
}

async function loadRecentReports(userId: string): Promise<HomeReport[]> {
  await failLostReports(userId);
  const reports = await prisma.report.findMany({
    where: {
      generatedById: userId,
      deleted: false,
      NOT: { ReportType: ReportType.VoterImport },
    },
    orderBy: { requestedAt: "desc" },
    take: HOME_REPORT_LIMIT,
    select: {
      id: true,
      title: true,
      requestedAt: true,
      status: true,
      fileKey: true,
    },
  });
  return Promise.all(
    reports.map(async (report): Promise<HomeReport> => {
      let fileUrl: string | null = null;
      if (report.status === JobStatus.COMPLETED && report.fileKey) {
        try {
          fileUrl = await getPresignedReadUrl(
            report.fileKey,
            HOME_REPORT_LINK_SECONDS,
          );
        } catch (error) {
          console.error(`home: no file link for report ${report.id}`, error);
        }
      }
      return {
        id: report.id,
        title: reportDisplayTitle(report.title),
        requestedAt: report.requestedAt,
        status: report.status,
        fileUrl,
      };
    }),
  );
}

async function loadCommittees(
  userId: string,
  privilegeLevel: PrivilegeLevel,
  term: { id: string; label: string },
): Promise<HomeCommittees> {
  const jurisdictions = await getUserJurisdictions(
    userId,
    term.id,
    privilegeLevel,
  );
  // Same scope as GET /api/committee/roster: none -> { OR: [] } -> no rows.
  const { rollups } = await loadCommitteeRollups(
    {
      termId: term.id,
      ...(jurisdictions !== null ? buildJurisdictionWhere(jurisdictions) : {}),
    },
    term.id,
  );
  return {
    termLabel: term.label,
    jurisdictions:
      jurisdictions?.map(({ cityTown, legDistrict }) => ({
        cityTown,
        legDistrict,
      })) ?? null,
    summary: summarizeEdRollups(rollups),
    // Countywide there is no list or pending link; the count is in Needs attention.
    top:
      jurisdictions === null
        ? []
        : rankCommittees(rollups).slice(0, HOME_COMMITTEE_LIMIT),
    onlyPendingCommitteeId:
      jurisdictions === null ? null : onlyPendingCommittee(rollups),
  };
}

export async function loadHomeSummary(
  userId: string,
  privilegeLevel: PrivilegeLevel,
): Promise<HomeSummary> {
  if (!hasPrivilegeFor(privilegeLevel, PrivilegeLevel.Leader)) {
    return { kind: "basic", reports: await loadRecentReports(userId) };
  }
  const countywide = hasPrivilegeFor(privilegeLevel, PrivilegeLevel.Admin);
  const term = await findActiveTerm();
  const [committees, reviewQueues, reports] = await Promise.all([
    term ? loadCommittees(userId, privilegeLevel, term) : null,
    term && countywide ? countReviewQueues(term.id) : null,
    loadRecentReports(userId),
  ]);
  return { kind: "committees", countywide, committees, reviewQueues, reports };
}
