import { AuditAction } from "@prisma/client";
import {
  formatCalendarDate,
  readStoredCalendarDate,
} from "@voter-file-tool/shared-validators";
import type { AuditMembershipSubject } from "~/lib/auditMembershipSubject";

function electionDay(value: unknown): string | null {
  const day = typeof value === "string" ? readStoredCalendarDate(value) : null;
  return day && formatCalendarDate(day, "medium");
}

/** Human-readable labels for AuditAction enum. */
export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  MEMBER_SUBMITTED: "Member Submitted",
  MEMBER_REJECTED: "Member Rejected",
  MEMBER_CONFIRMED: "Member Confirmed",
  MEMBER_ACTIVATED: "Member Activated",
  MEMBER_RESIGNED: "Member Resigned",
  MEMBER_REMOVED: "Member Removed",
  MEMBER_EXIT_REPORTED: "Member Exit Reported",
  MEMBER_EXIT_REPORT_REJECTED: "Member Exit Report Rejected",
  MISSING_COMMITTEES_CREATED: "Missing Committees Created",
  PETITION_RECORDED: "Petition Recorded",
  SEAT_PETITIONED_BACKFILLED: "Seat Petitioned (Backfill)",
  MEETING_CREATED: "Meeting Created",
  REPORT_GENERATED: "Report Generated",
  TERM_CREATED: "Term Created",
  TERM_UPDATED: "Term Updated",
  GOVERNANCE_CONFIG_UPDATED: "Governance Config Updated",
  JURISDICTION_ASSIGNED: "Jurisdiction Assigned",
  JURISDICTION_REMOVED: "Jurisdiction Removed",
  DISCREPANCY_RESOLVED: "Discrepancy Resolved",
  DISCREPANCY_ACCEPTED: "Discrepancy Accepted",
  DISCREPANCY_REJECTED: "Discrepancy Rejected",
  DISCREPANCY_UNDONE: "Discrepancy Undone",
  CROSSWALK_IMPORTED: "Crosswalk Imported",
  WEIGHTED_TABLE_IMPORTED: "Weighted Table Imported",
  OFFICE_NAMES_BULK_CREATED: "Office Names Bulk Created",
  ELECTION_DATES_BULK_CREATED: "Election Dates Bulk Created",
  OFFICE_NAME_CREATED: "Office Name Created",
  OFFICE_NAME_DELETED: "Office Name Deleted",
  ELECTION_DATE_CREATED: "Election Date Created",
  ELECTION_DATE_DELETED: "Election Date Deleted",
  ELECTION_DATE_UPDATED: "Election Date Updated",
  VALUE_ALIAS_CREATED: "Spelling Grouped",
  VALUE_ALIAS_DELETED: "Spelling Separated",
  PRIVILEGE_CHANGED: "Access Changed",
  PETITION_CORRECTED: "Petition Corrected",
  PETITION_REOPENED: "Petition Reopened",
};

export type AuditEntityTypeOption = {
  readonly value: string;
  readonly label: string;
  readonly description: string;
};

/**
 * Record types shown in the audit filter dropdown, sorted alphabetically by label.
 *
 * Only include types that some code path actually writes to `AuditLog.entityType` —
 * an option that can never match reads as "this never happened" rather than
 * "this was never recorded". `auditUtils.test.ts` asserts both directions.
 */
export const AUDIT_ENTITY_TYPE_OPTIONS: readonly AuditEntityTypeOption[] = [
  {
    value: "CommitteeList",
    label: "Committee",
    description: "Petition results, and weighted-table imports of LTED weights",
  },
  {
    value: "CommitteeMembership",
    label: "Committee membership",
    description: "Adds, removals, activations, and petition outcomes",
  },
  {
    value: "Seat",
    label: "Committee seat",
    description: "Seats marked petitioned by the backfill",
  },
  {
    value: "CommitteeTerm",
    label: "Committee term",
    description: "Committee term create, edit, and active-term changes",
  },
  {
    value: "LtedDistrictCrosswalk",
    label: "District crosswalk",
    description: "Legislative-to-election district crosswalk data",
  },
  {
    value: "ElectionDate",
    label: "Election date",
    description: "Election dates added or removed",
  },
  {
    value: "EligibilityFlag",
    label: "Eligibility flag",
    description: "BOE eligibility flag reviews",
  },
  {
    value: "CommitteeGovernanceConfig",
    label: "Governance config",
    description: "Committee rules and governance settings",
  },
  {
    value: "MeetingRecord",
    label: "Meeting",
    description: "Committee meeting records",
  },
  {
    value: "OfficeName",
    label: "Office name",
    description: "Election office names added or removed",
  },
  {
    value: "VoterValueAlias",
    label: "Spelling group",
    description: "City spellings grouped or separated",
  },
  {
    value: "CommitteeUploadDiscrepancy",
    label: "Upload discrepancy",
    description: "Bulk upload conflict resolution",
  },
  {
    value: "User",
    label: "User access",
    description: "Access taken away from a person",
  },
  {
    value: "UserJurisdiction",
    label: "User jurisdiction",
    description: "Leader jurisdiction assignments and removals",
  },
];

const AUDIT_ENTITY_TYPE_LABELS = new Map(
  AUDIT_ENTITY_TYPE_OPTIONS.map((option) => [option.value, option.label]),
);

/** Returns the registry entry for a stored entityType value, if known. */
export function getAuditEntityTypeOption(
  value: string,
): AuditEntityTypeOption | undefined {
  return AUDIT_ENTITY_TYPE_OPTIONS.find((option) => option.value === value);
}

/** Human-readable label for an audit record type; falls back to the raw value. */
export function formatEntityTypeLabel(entityType: string): string {
  return AUDIT_ENTITY_TYPE_LABELS.get(entityType) ?? entityType;
}

/** Minimal audit entry shape used to generate a summary (from API list/detail or export row). */
export interface AuditEntryForSummary {
  action: AuditAction;
  entityType: string;
  entityId: string;
  beforeValue?: Record<string, unknown> | null;
  afterValue?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

/** Parses metadata.subject when present on a CommitteeMembership audit entry. */
export function extractMembershipSubject(
  metadata: unknown,
): AuditMembershipSubject | null {
  if (!isRecord(metadata) || !isRecord(metadata.subject)) {
    return null;
  }

  const subject = metadata.subject;
  const memberName =
    typeof subject.memberName === "string" ? subject.memberName : null;
  const voterRecordId =
    typeof subject.voterRecordId === "string" ? subject.voterRecordId : null;
  const committeeListId =
    typeof subject.committeeListId === "number"
      ? subject.committeeListId
      : null;
  const termId = typeof subject.termId === "string" ? subject.termId : null;
  const termLabel =
    typeof subject.termLabel === "string" ? subject.termLabel : null;
  const cityTown =
    typeof subject.cityTown === "string" ? subject.cityTown : null;
  const electionDistrict =
    typeof subject.electionDistrict === "number"
      ? subject.electionDistrict
      : null;

  if (
    memberName == null ||
    voterRecordId == null ||
    committeeListId == null ||
    termId == null ||
    termLabel == null ||
    cityTown == null ||
    electionDistrict == null
  ) {
    return null;
  }

  const legDistrict =
    typeof subject.legDistrict === "number" ? subject.legDistrict : null;
  const seatNumber =
    typeof subject.seatNumber === "number"
      ? subject.seatNumber
      : subject.seatNumber === null
        ? null
        : undefined;

  return {
    memberName,
    voterRecordId,
    committeeListId,
    termId,
    termLabel,
    cityTown,
    legDistrict,
    electionDistrict,
    ...(seatNumber !== undefined ? { seatNumber } : {}),
  };
}

/** Formats committee location from a membership subject snapshot. */
export function formatCommitteeLocation(
  subject: Pick<
    AuditMembershipSubject,
    "cityTown" | "legDistrict" | "electionDistrict"
  >,
): string {
  const locationParts: string[] = [subject.cityTown];
  if (subject.legDistrict != null) {
    locationParts.push(`LD ${subject.legDistrict}`);
  }
  locationParts.push(`ED ${subject.electionDistrict}`);
  return locationParts.join(" ");
}

/** Formats committee context including optional seat and term label. */
export function formatCommitteeContext(
  subject: AuditMembershipSubject,
): string {
  const location = formatCommitteeLocation(subject);
  const seatPart =
    subject.seatNumber != null ? ` · Seat ${subject.seatNumber}` : "";
  return `${location}${seatPart} · ${subject.termLabel}`;
}

type SummaryContext = {
  name: string | null;
  location: string | null;
  seatNumber: number | null;
};

/** Resolves display fields from metadata.subject and legacy flat fields. */
function resolveSummaryContext(entry: AuditEntryForSummary): SummaryContext {
  const after = entry.afterValue ?? {};
  const meta = entry.metadata ?? {};
  const subject = extractMembershipSubject(meta);

  const rawName =
    subject?.memberName ??
    (typeof after.memberName === "string"
      ? after.memberName
      : typeof after.name === "string"
        ? after.name
        : typeof meta.memberName === "string"
          ? meta.memberName
          : null);
  const name = rawName === "" ? null : rawName;

  const location = subject
    ? formatCommitteeLocation(subject)
    : (() => {
        const cityTown =
          typeof after.cityTown === "string" ? after.cityTown : null;
        const legDistrict =
          typeof after.legDistrict === "number"
            ? after.legDistrict
            : typeof after.legDistrict === "string"
              ? parseInt(after.legDistrict, 10)
              : null;
        const electionDistrict =
          typeof after.electionDistrict === "number"
            ? after.electionDistrict
            : typeof after.electionDistrict === "string"
              ? parseInt(after.electionDistrict, 10)
              : null;

        const locationParts: string[] = [];
        if (cityTown) locationParts.push(cityTown);
        if (legDistrict != null && !Number.isNaN(legDistrict)) {
          locationParts.push(`LD ${legDistrict}`);
        }
        if (electionDistrict != null && !Number.isNaN(electionDistrict)) {
          locationParts.push(`ED ${electionDistrict}`);
        }
        return locationParts.length > 0 ? locationParts.join(" ") : null;
      })();

  const seatNumber =
    subject?.seatNumber ??
    (typeof after.seatNumber === "number"
      ? after.seatNumber
      : typeof after.seatNumber === "string"
        ? parseInt(after.seatNumber, 10)
        : null);

  return {
    name,
    location,
    seatNumber:
      seatNumber != null && !Number.isNaN(seatNumber) ? seatNumber : null,
  };
}

/** Produces a human-readable one-liner for the audit entry. */
export function buildSummary(entry: AuditEntryForSummary): string {
  const { action, entityType, entityId, beforeValue, afterValue, metadata } =
    entry;
  const before = beforeValue ?? {};
  const after = afterValue ?? {};
  const meta = metadata ?? {};
  const { name, location, seatNumber } = resolveSummaryContext(entry);

  const removalReason =
    typeof after.removalReason === "string"
      ? after.removalReason
      : typeof meta.removalReason === "string"
        ? meta.removalReason
        : null;

  switch (action) {
    case AuditAction.MEMBER_ACTIVATED:
      if (entityType === "CommitteeMembership" && (name ?? location)) {
        return `${name ?? "Member"} activated${location ? ` in ${location}` : ""}${seatNumber != null ? ` Seat ${seatNumber}` : ""}`.trim();
      }
      return `Member activated (${formatEntityTypeLabel(entityType)})`;
    case AuditAction.MEMBER_REMOVED:
      if (entityType === "CommitteeMembership") {
        const who = name ?? "Member";
        return removalReason
          ? `${who} removed (${removalReason})`
          : `${who} removed`;
      }
      return `Removed (${formatEntityTypeLabel(entityType)})`;
    case AuditAction.MEMBER_RESIGNED:
      if (entityType === "CommitteeMembership" && (name ?? location)) {
        return `${name ?? "Member"} resigned${location ? ` from ${location}` : ""}`.trim();
      }
      return `Member resigned (${formatEntityTypeLabel(entityType)})`;
    case "MEMBER_SUBMITTED":
      return entityType === "CommitteeMembership"
        ? `${name ?? "Member"} submitted for committee${location ? ` (${location})` : ""}`
        : `Submitted (${formatEntityTypeLabel(entityType)})`;
    case AuditAction.MEMBER_REJECTED:
      return entityType === "CommitteeMembership"
        ? `${name ?? "Request"} rejected${location ? ` (${location})` : ""}`
        : `Rejected (${formatEntityTypeLabel(entityType)})`;
    case AuditAction.MEMBER_CONFIRMED:
      return entityType === "CommitteeMembership"
        ? `${name ?? "Member"} confirmed${location ? ` (${location})` : ""}`
        : `Confirmed (${formatEntityTypeLabel(entityType)})`;
    case "PETITION_RECORDED":
      if (meta.source === "discrepancy_undo") {
        return location && seatNumber != null
          ? `Petition outcome reversed for ${location} Seat ${seatNumber}`
          : "Petition outcome reversed (discrepancy undo)";
      }
      if (location && seatNumber != null) {
        return `Petition outcome recorded for ${location} Seat ${seatNumber}`;
      }
      if (location) return `Petition outcome recorded for ${location}`;
      return "Petition outcome recorded";
    case AuditAction.PETITION_CORRECTED:
    case AuditAction.PETITION_REOPENED: {
      const change =
        action === AuditAction.PETITION_CORRECTED ? "corrected" : "reopened";
      const who = entityType === "CommitteeMembership" && name ? `${name}, ` : "";
      return location
        ? `Petition result ${change}: ${who}${location}`
        : `Petition result ${change}`;
    }
    case AuditAction.MEETING_CREATED:
      return typeof after.title === "string"
        ? `Meeting created: ${after.title}`
        : "Meeting created";
    case "REPORT_GENERATED":
      return typeof after.title === "string"
        ? `Report generated: ${after.title}`
        : "Report generated";
    case AuditAction.TERM_CREATED:
      return typeof after.label === "string"
        ? `Term created: ${after.label}`
        : "Term created";
    case AuditAction.TERM_UPDATED:
      if (after.isActive === true) {
        return typeof after.label === "string"
          ? `Term activated: ${after.label}`
          : "Term activated";
      }
      return typeof after.label === "string"
        ? `Term updated: ${after.label}`
        : "Term updated";
    case AuditAction.ELECTION_DATES_BULK_CREATED:
    case AuditAction.OFFICE_NAMES_BULK_CREATED: {
      // Bulk rows carry a synthetic `bulk-<timestamp>` entityId, so the counts in
      // metadata are the only meaningful thing to show.
      const noun =
        action === AuditAction.ELECTION_DATES_BULK_CREATED
          ? "election date"
          : "office name";
      const createdCount =
        typeof meta.createdCount === "number" ? meta.createdCount : null;
      const skippedCount =
        typeof meta.skippedCount === "number" ? meta.skippedCount : null;
      if (createdCount === null) {
        return `Bulk added ${noun}s`;
      }
      const plural = createdCount === 1 ? "" : "s";
      return skippedCount
        ? `Bulk added ${createdCount} ${noun}${plural} (${skippedCount} skipped)`
        : `Bulk added ${createdCount} ${noun}${plural}`;
    }
    case AuditAction.ELECTION_DATE_CREATED:
    case AuditAction.ELECTION_DATE_DELETED: {
      const created = action === AuditAction.ELECTION_DATE_CREATED;
      const label = electionDay(created ? after.date : before.date);
      const verb = created ? "added" : "deleted";
      return label
        ? `Election date ${verb}: ${label}`
        : `Election date ${verb}`;
    }
    case AuditAction.ELECTION_DATE_UPDATED: {
      const summary =
        after.isPrimary === true
          ? "Election date marked as a primary"
          : "Election date no longer marked as a primary";
      const label = electionDay(after.date);
      return label ? `${summary}: ${label}` : summary;
    }
    case AuditAction.VALUE_ALIAS_CREATED:
    case AuditAction.VALUE_ALIAS_DELETED: {
      const grouped = action === AuditAction.VALUE_ALIAS_CREATED;
      const { variant, preferred } = grouped ? after : before;
      const verb = grouped ? "Spelling grouped" : "Spelling separated";
      return typeof variant === "string" && typeof preferred === "string"
        ? `${verb}: ${variant} ${grouped ? "under" : "from"} ${preferred}`
        : verb;
    }
    case AuditAction.OFFICE_NAME_CREATED:
    case AuditAction.OFFICE_NAME_DELETED: {
      const created = action === AuditAction.OFFICE_NAME_CREATED;
      const raw = created ? after.officeName : before.officeName;
      const verb = created ? "added" : "deleted";
      return typeof raw === "string"
        ? `Office name ${verb}: ${raw}`
        : `Office name ${verb}`;
    }
    case AuditAction.GOVERNANCE_CONFIG_UPDATED:
      return "Governance config updated";
    case AuditAction.PRIVILEGE_CHANGED: {
      const who = typeof meta.email === "string" ? ` for ${meta.email}` : "";
      return after.privilegeLevel === null
        ? `Access revoked${who}`
        : `Access changed${who}`;
    }
    case "JURISDICTION_ASSIGNED":
      return location
        ? `Jurisdiction assigned: ${location}`
        : "Jurisdiction assigned";
    case AuditAction.DISCREPANCY_RESOLVED:
      return entityType === "CommitteeMembership"
        ? `Discrepancy resolved${name ? `: ${name}` : ""}`
        : "Discrepancy resolved";
    case AuditAction.DISCREPANCY_ACCEPTED: {
      const vrcnum = typeof meta.VRCNUM === "string" ? meta.VRCNUM : null;
      return vrcnum
        ? `Upload discrepancy accepted for ${vrcnum}`
        : "Upload discrepancy accepted";
    }
    case AuditAction.DISCREPANCY_REJECTED: {
      const vrcnum = typeof meta.VRCNUM === "string" ? meta.VRCNUM : null;
      return vrcnum
        ? `Upload discrepancy rejected for ${vrcnum}`
        : "Upload discrepancy rejected";
    }
    case AuditAction.DISCREPANCY_UNDONE: {
      const vrcnum = typeof meta.VRCNUM === "string" ? meta.VRCNUM : null;
      return vrcnum
        ? `Upload discrepancy undo for ${vrcnum}`
        : "Upload discrepancy undone";
    }
    default:
      return `${AUDIT_ACTION_LABELS[action] ?? action} — ${formatEntityTypeLabel(entityType)} ${entityId.slice(0, 8)}`;
  }
}

/** Builds a drawer title from action label and summary text. */
export function buildDrawerTitle(
  entry: AuditEntryForSummary & { timestamp?: string },
): string {
  const summary = buildSummary(entry);
  const actionLabel = AUDIT_ACTION_LABELS[entry.action] ?? entry.action;
  return `${actionLabel} — ${summary}`;
}
