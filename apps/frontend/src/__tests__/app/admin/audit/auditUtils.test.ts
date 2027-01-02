import { AuditAction } from "@prisma/client";
import {
  AUDIT_ENTITY_TYPE_OPTIONS,
  buildSummary,
  extractMembershipSubject,
  formatCommitteeLocation,
  formatCommitteeContext,
  formatEntityTypeLabel,
  getAuditEntityTypeOption,
} from "~/app/admin/audit/auditUtils";
import { DEFAULT_ACTIVE_TERM_ID } from "../../../utils/testUtils";

const membershipSubject = {
  memberName: "Jane Smith",
  voterRecordId: "VRC123",
  committeeListId: 1,
  termId: DEFAULT_ACTIVE_TERM_ID,
  termLabel: "2024–2026",
  cityTown: "Brighton",
  legDistrict: 28,
  electionDistrict: 3,
  seatNumber: 2,
};

describe("auditUtils membership subject", () => {
  it("extractMembershipSubject parses metadata.subject", () => {
    expect(extractMembershipSubject({ subject: membershipSubject })).toEqual(
      membershipSubject,
    );
    expect(extractMembershipSubject(null)).toBeNull();
  });

  it("formatCommitteeLocation and formatCommitteeContext render readable labels", () => {
    expect(formatCommitteeLocation(membershipSubject)).toBe(
      "Brighton LD 28 ED 3",
    );
    expect(formatCommitteeContext(membershipSubject)).toBe(
      "Brighton LD 28 ED 3 · Seat 2 · 2024–2026",
    );
  });

  it("buildSummary uses metadata.subject for membership actions", () => {
    const baseEntry = {
      entityType: "CommitteeMembership",
      entityId: "cm-1",
      beforeValue: { status: "ACTIVE" },
      afterValue: { status: "REMOVED", removalReason: "PARTY_CHANGE" },
      metadata: { subject: membershipSubject },
    };

    expect(
      buildSummary({
        ...baseEntry,
        action: AuditAction.MEMBER_ACTIVATED,
        afterValue: { status: "ACTIVE", seatNumber: 2 },
      }),
    ).toBe("Jane Smith activated in Brighton LD 28 ED 3 Seat 2");

    expect(
      buildSummary({
        ...baseEntry,
        action: AuditAction.MEMBER_REMOVED,
      }),
    ).toBe("Jane Smith removed (PARTY_CHANGE)");

    expect(
      buildSummary({
        entityType: "CommitteeMembership",
        entityId: "cm-1",
        action: AuditAction.MEMBER_SUBMITTED,
        afterValue: { status: "SUBMITTED" },
        metadata: { subject: membershipSubject },
      }),
    ).toBe("Jane Smith submitted for committee (Brighton LD 28 ED 3)");

    expect(
      buildSummary({
        entityType: "CommitteeMembership",
        entityId: "cm-1",
        action: AuditAction.PETITION_RECORDED,
        afterValue: { status: "ACTIVE", seatNumber: 2 },
        metadata: { subject: membershipSubject },
      }),
    ).toBe("Petition outcome recorded for Brighton LD 28 ED 3 Seat 2");

    expect(
      buildSummary({
        entityType: "CommitteeMembership",
        entityId: "cm-1",
        action: AuditAction.PETITION_CORRECTED,
        metadata: { subject: membershipSubject },
      }),
    ).toBe("Petition result corrected: Jane Smith, Brighton LD 28 ED 3");
    expect(
      buildSummary({
        entityType: "CommitteeList",
        entityId: "1",
        action: AuditAction.PETITION_REOPENED,
        afterValue: { cityTown: "Brighton", legDistrict: 28, electionDistrict: 3 },
      }),
    ).toBe("Petition result reopened: Brighton LD 28 ED 3");
  });
});

describe("auditUtils entity type labels", () => {
  /**
   * Every entityType any code path writes to `AuditLog.entityType`.
   *
   * This list is maintained by hand, so it only catches drift if you update it —
   * re-derive it whenever you add audit logging. The helpers take it as
   * `entity: { type }`, and some writes bypass the helpers
   * entirely (`packages/shared-prisma/src/boeEligibilityFlagging.ts` calls
   * `db.auditLog.create` directly), so the search has to cover both:
   *
   *   grep -rn --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=dist -A8 \
   *     -E 'logAuditEvent\(|logAuditEvents?OrThrow\(|auditLog\.create\(' apps packages
   */
  const LOGGED_ENTITY_TYPES = [
    "CommitteeList",
    "CommitteeMembership",
    "CommitteeTerm",
    "CommitteeUploadDiscrepancy",
    "MeetingRecord",
    "CommitteeGovernanceConfig",
    "User",
    "UserJurisdiction",
    "EligibilityFlag",
    "LtedDistrictCrosswalk",
    "Seat",
    "OfficeName",
    "ElectionDate",
    "VoterValueAlias",
  ] as const;

  it("formatEntityTypeLabel returns human-readable labels for known types", () => {
    expect(formatEntityTypeLabel("CommitteeMembership")).toBe(
      "Committee membership",
    );
    expect(formatEntityTypeLabel("MeetingRecord")).toBe("Meeting");
    expect(formatEntityTypeLabel("UserJurisdiction")).toBe("User jurisdiction");
  });

  it("formatEntityTypeLabel falls back to raw value for unknown types", () => {
    expect(formatEntityTypeLabel("FutureRecordType")).toBe("FutureRecordType");
  });

  it("buildSummary says whose access was revoked", () => {
    const entry = {
      action: AuditAction.PRIVILEGE_CHANGED,
      entityType: "User",
      entityId: "user-1",
      metadata: { email: "lee@example.test" },
    };
    expect(buildSummary({ ...entry, afterValue: { privilegeLevel: null } })).toBe(
      "Access revoked for lee@example.test",
    );
    expect(
      buildSummary({ ...entry, afterValue: { privilegeLevel: "Leader" } }),
    ).toBe("Access changed for lee@example.test");
  });

  it("buildSummary describes bulk election-config adds from metadata counts", () => {
    expect(
      buildSummary({
        action: AuditAction.OFFICE_NAMES_BULK_CREATED,
        entityType: "OfficeName",
        entityId: "bulk-1756512000000",
        metadata: { createdCount: 12, skippedCount: 0 },
      }),
    ).toBe("Bulk added 12 office names");

    expect(
      buildSummary({
        action: AuditAction.ELECTION_DATES_BULK_CREATED,
        entityType: "ElectionDate",
        entityId: "bulk-1756512000000",
        metadata: { createdCount: 1, skippedCount: 3 },
      }),
    ).toBe("Bulk added 1 election date (3 skipped)");

    // Without counts there is nothing to say: the synthetic entityId is not worth showing.
    expect(
      buildSummary({
        action: AuditAction.ELECTION_DATES_BULK_CREATED,
        entityType: "ElectionDate",
        entityId: "bulk-1756512000000",
      }),
    ).toBe("Bulk added election dates");
  });

  it.each([
    ["a plain day", "2026-11-03", "Election date added: Nov 3, 2026"],
    ["an older full ISO string", "2026-11-03T00:00:00.000Z", "Election date added: Nov 3, 2026"],
    ["an unreadable value", "not a date", "Election date added"],
    ["no value", undefined, "Election date added"],
  ])("buildSummary reads an election date saved as %s", (_saved, date, expected) => {
    expect(
      buildSummary({
        action: AuditAction.ELECTION_DATE_CREATED,
        entityType: "ElectionDate",
        entityId: "3",
        afterValue: { id: 3, date },
      }),
    ).toBe(expected);
  });

  it("buildSummary describes single-record election-config edits", () => {
    expect(
      buildSummary({
        action: AuditAction.ELECTION_DATE_CREATED,
        entityType: "ElectionDate",
        entityId: "3",
        afterValue: { id: 3, date: "2026-11-03T00:00:00.000Z" },
      }),
    ).toBe("Election date added: Nov 3, 2026");

    expect(
      buildSummary({
        action: AuditAction.ELECTION_DATE_DELETED,
        entityType: "ElectionDate",
        entityId: "3",
        beforeValue: { id: 3, date: "2026-11-03T00:00:00.000Z" },
      }),
    ).toBe("Election date deleted: Nov 3, 2026");

    expect(
      buildSummary({
        action: AuditAction.ELECTION_DATE_UPDATED,
        entityType: "ElectionDate",
        entityId: "3",
        afterValue: {
          id: 3,
          date: "2027-06-22T00:00:00.000Z",
          isPrimary: true,
        },
      }),
    ).toBe("Election date marked as a primary: Jun 22, 2027");

    expect(
      buildSummary({
        action: AuditAction.ELECTION_DATE_UPDATED,
        entityType: "ElectionDate",
        entityId: "3",
        afterValue: {
          id: 3,
          date: "2027-06-22T00:00:00.000Z",
          isPrimary: false,
        },
      }),
    ).toBe("Election date no longer marked as a primary: Jun 22, 2027");

    expect(
      buildSummary({
        action: AuditAction.OFFICE_NAME_CREATED,
        entityType: "OfficeName",
        entityId: "4",
        afterValue: { id: 4, officeName: "Mayor" },
      }),
    ).toBe("Office name added: Mayor");

    expect(
      buildSummary({
        action: AuditAction.OFFICE_NAME_DELETED,
        entityType: "OfficeName",
        entityId: "4",
        beforeValue: { id: 4, officeName: "Mayor" },
      }),
    ).toBe("Office name deleted: Mayor");
  });

  it("buildSummary names both spellings when one is grouped or separated", () => {
    const alias = { variant: "W HENRIETTA", preferred: "WEST HENRIETTA" };
    const entry = { entityType: "VoterValueAlias", entityId: "1" };
    expect(
      buildSummary({
        ...entry,
        action: AuditAction.VALUE_ALIAS_CREATED,
        afterValue: alias,
      }),
    ).toBe("Spelling grouped: W HENRIETTA under WEST HENRIETTA");
    expect(
      buildSummary({
        ...entry,
        action: AuditAction.VALUE_ALIAS_DELETED,
        beforeValue: alias,
      }),
    ).toBe("Spelling separated: W HENRIETTA from WEST HENRIETTA");
  });

  it("AUDIT_ENTITY_TYPE_OPTIONS includes all currently logged entity types", () => {
    const optionValues = AUDIT_ENTITY_TYPE_OPTIONS.map(
      (option) => option.value,
    );
    for (const entityType of LOGGED_ENTITY_TYPES) {
      expect(optionValues).toContain(entityType);
    }
  });

  it("AUDIT_ENTITY_TYPE_OPTIONS offers no record type that is never logged", () => {
    // A filter option nothing writes always returns an empty table, which an admin
    // reads as "this never happened" instead of "this was never recorded".
    for (const option of AUDIT_ENTITY_TYPE_OPTIONS) {
      expect(LOGGED_ENTITY_TYPES).toContain(option.value);
    }
  });

  it("AUDIT_ENTITY_TYPE_OPTIONS is sorted alphabetically by label", () => {
    const labels = AUDIT_ENTITY_TYPE_OPTIONS.map((option) => option.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
  });

  it("getAuditEntityTypeOption returns description for known types", () => {
    expect(getAuditEntityTypeOption("EligibilityFlag")).toEqual(
      expect.objectContaining({
        label: "Eligibility flag",
        description: "BOE eligibility flag reviews",
      }),
    );
    expect(getAuditEntityTypeOption("UnknownType")).toBeUndefined();
  });

  it("buildSummary fallback uses label for non-membership entity types", () => {
    expect(
      buildSummary({
        action: AuditAction.MEMBER_REMOVED,
        entityType: "EligibilityFlag",
        entityId: "flag-1",
      }),
    ).toBe("Removed (Eligibility flag)");
  });

  it("buildSummary describes term create, update, and activate", () => {
    expect(
      buildSummary({
        action: AuditAction.TERM_CREATED,
        entityType: "CommitteeTerm",
        entityId: "term-1",
        afterValue: { label: "2026–2028" },
      }),
    ).toBe("Term created: 2026–2028");

    expect(
      buildSummary({
        action: AuditAction.TERM_UPDATED,
        entityType: "CommitteeTerm",
        entityId: "term-1",
        afterValue: { label: "2026–2028" },
      }),
    ).toBe("Term updated: 2026–2028");

    expect(
      buildSummary({
        action: AuditAction.TERM_UPDATED,
        entityType: "CommitteeTerm",
        entityId: "term-1",
        afterValue: { label: "2026–2028", isActive: true },
      }),
    ).toBe("Term activated: 2026–2028");
  });
});

it("names a committee without a legislative district by its town and ED", () => {
  const subject = { ...membershipSubject, legDistrict: -1 };
  expect(formatCommitteeLocation(subject)).toBe("Brighton ED 3");
  expect(formatCommitteeContext(subject)).toBe(
    "Brighton ED 3 · Seat 2 · 2024–2026",
  );
  expect(
    buildSummary({
      action: AuditAction.MEMBER_ACTIVATED,
      entityType: "CommitteeMembership",
      entityId: "cm-1",
      afterValue: { status: "ACTIVE", seatNumber: 2 },
      metadata: { subject },
    }),
  ).toBe("Jane Smith activated in Brighton ED 3 Seat 2");
});

it("names the committee of an entry with no member snapshot, with its district only when it has one", () => {
  const summary = (legDistrict: number) =>
    buildSummary({
      action: AuditAction.MEMBER_ACTIVATED,
      entityType: "CommitteeMembership",
      entityId: "cm-1",
      afterValue: {
        status: "ACTIVE",
        cityTown: "Brighton",
        legDistrict,
        electionDistrict: 3,
      },
    });
  expect(summary(28)).toContain("Brighton LD 28 ED 3");
  expect(summary(-1)).toContain("Brighton ED 3");
});
