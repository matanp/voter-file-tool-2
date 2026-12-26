import prisma from "~/lib/prisma";
import { findActiveTerm } from "~/app/api/lib/committeeValidation";
import { loadAdminNavStatus } from "~/app/api/lib/adminNavStatus";
import { openInviteWhere } from "~/lib/invites/validity";
import type { AdminNavStatus } from "~/config/adminNav";
import { serializeAuditFilters, DEFAULT_AUDIT_FILTERS } from "./audit/auditFilterState";
import { buildSummary, type AuditEntryForSummary } from "./audit/auditUtils";

export const RECENT_AUDIT_LIMIT = 5;

export type RecentAuditEntry = {
  id: string;
  summary: string;
  who: string;
  timestamp: Date;
  /** The Audit Trail filtered to this entry's action, newest first. */
  href: string;
};

export type AdminHome = {
  term: { id: string; label: string } | null;
  status: AdminNavStatus;
  /** Unused invites that have not been deleted. */
  invites: { open: number; expired: number };
  recentAudit: RecentAuditEntry[];
};

async function countUnusedInvites(): Promise<AdminHome["invites"]> {
  const now = new Date();
  const [open, expired] = await Promise.all([
    prisma.invite.count({ where: openInviteWhere(now) }),
    prisma.invite.count({
      where: { usedAt: null, deleted: false, expiresAt: { lte: now } },
    }),
  ]);
  return { open, expired };
}

async function loadRecentAudit(): Promise<RecentAuditEntry[]> {
  const rows = await prisma.auditLog.findMany({
    orderBy: { timestamp: "desc" },
    take: RECENT_AUDIT_LIMIT,
    include: { user: { select: { name: true, email: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    summary: buildSummary({
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      beforeValue: row.beforeValue as AuditEntryForSummary["beforeValue"],
      afterValue: row.afterValue as AuditEntryForSummary["afterValue"],
      metadata: row.metadata as AuditEntryForSummary["metadata"],
    }),
    who: row.user.name ?? row.user.email,
    timestamp: row.timestamp,
    href: `/admin/audit?${serializeAuditFilters({
      ...DEFAULT_AUDIT_FILTERS,
      action: row.action,
    }).toString()}`,
  }));
}

/** Data for the Admin home. Callers must have checked actual Admin privilege first. */
export async function loadAdminHome(): Promise<AdminHome> {
  const [term, status, invites, recentAudit] = await Promise.all([
    findActiveTerm(),
    loadAdminNavStatus(),
    countUnusedInvites(),
    loadRecentAudit(),
  ]);
  return {
    term: term && { id: term.id, label: term.label },
    status,
    invites,
    recentAudit,
  };
}
