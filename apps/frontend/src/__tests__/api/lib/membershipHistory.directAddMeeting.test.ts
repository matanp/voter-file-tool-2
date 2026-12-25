/** Committee History for an Admin's direct add that names the appointing meeting (leader-feedback 07). */
import {
  buildHistoryEvents,
  type HistoryAuditRow,
  type HistoryMembershipRow,
} from "~/app/api/lib/membershipHistory";

const membership: HistoryMembershipRow = {
  id: "m-1",
  voterRecordId: "V1",
  seatNumber: 1,
  submissionMetadata: null,
  voterRecord: { firstName: "Ada", middleInitial: null, lastName: "Added", suffixName: null },
  status: "ACTIVE",
  resignationLetterKey: null,
  resignationLetterContentType: null,
  resignationLetterFileName: null,
};

const meeting = {
  id: "meeting-1",
  meetingDate: new Date("2026-11-20T00:00:00Z"),
  meetingType: "EXECUTIVE_COMMITTEE" as const,
  notes: null,
};

const auditRow = (overrides: Partial<HistoryAuditRow>): HistoryAuditRow => ({
  id: "a-1",
  action: "MEMBER_ACTIVATED",
  entityId: "m-1",
  timestamp: new Date("2026-11-21T00:00:00Z"),
  userRole: "Admin",
  beforeValue: null,
  afterValue: { status: "ACTIVE", seatNumber: 1 },
  metadata: {},
  user: { name: "Ada Admin" },
  ...overrides,
});

const build = (rows: HistoryAuditRow[]) =>
  buildHistoryEvents(rows, {
    isAdmin: true,
    membershipsById: new Map([["m-1", membership]]),
    membershipsByVoterRecordId: new Map([["V1", membership]]),
    meetingsById: new Map([["meeting-1", meeting]]),
  });

describe("history for a direct add with a meeting", () => {
  it("should keep the activation and attach its meeting", () => {
    const events = build([
      auditRow({ metadata: { meetingRecordId: "meeting-1" } }),
    ]);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "activated",
      source: "meeting",
      meeting: { id: "meeting-1", meetingDate: "2026-11-20T00:00:00.000Z" },
    });
  });

  it("should still fold an accept's activation into its confirmation", () => {
    const accepted = { meetingRecordId: "meeting-1" };
    const events = build([
      auditRow({
        id: "a-2",
        afterValue: { status: "ACTIVE", seatNumber: 1, ...accepted },
        metadata: accepted,
      }),
      auditRow({
        id: "a-1",
        action: "MEMBER_CONFIRMED",
        afterValue: { status: "CONFIRMED", seatNumber: 1, ...accepted },
        metadata: accepted,
      }),
    ]);

    expect(events.map((e) => e.kind)).toEqual(["confirmed"]);
  });
});
