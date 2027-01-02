/**
 * Schema-level tests for the request, petition outcome, meeting, bulk decision and jurisdiction
 * schemas in validations/committee.ts.
 */

import {
  assignJurisdictionSchema,
  committeeDataSchema,
  committeeRequestDataSchema,
  handleCommitteeRequestDataSchema,
  isValidMemberPhone,
  bulkDecisionSchema,
  createMeetingSchema,
  inviteJurisdictionSchema,
  recordPetitionOutcomeSchema,
} from "~/lib/validations/committee";

type Outcome = "WON_PRIMARY" | "LOST_PRIMARY" | "TIE" | "UNOPPOSED";

function petitionOutcome(
  outcomes: Outcome[],
  overrides: Record<string, unknown> = {},
) {
  return {
    committeeListId: 1,
    seatNumber: 1,
    primaryDate: "2026-06-23",
    candidates: outcomes.map((outcome, i) => ({
      voterRecordId: `NY00000${i + 1}`,
      outcome,
    })),
    ...overrides,
  };
}

describe("recordPetitionOutcomeSchema", () => {
  it.each([
    ["one winner and two losers", ["WON_PRIMARY", "LOST_PRIMARY", "LOST_PRIMARY"]],
    ["one unopposed candidate", ["UNOPPOSED"]],
    ["an all-TIE result", ["TIE", "TIE"]],
  ] as [string, Outcome[]][])("accepts %s", (_label, outcomes) => {
    expect(recordPetitionOutcomeSchema.safeParse(petitionOutcome(outcomes)).success).toBe(true);
  });

  it.each([
    ["two winners", ["WON_PRIMARY", "WON_PRIMARY"]],
    ["no winner among non-TIE outcomes", ["LOST_PRIMARY", "TIE"]],
  ] as [string, Outcome[]][])("rejects %s", (_label, outcomes) => {
    expect(recordPetitionOutcomeSchema.safeParse(petitionOutcome(outcomes)).success).toBe(false);
  });

  it.each(["", "   ", "not-a-date"])("rejects primaryDate %j", (primaryDate) => {
    const result = recordPetitionOutcomeSchema.safeParse(
      petitionOutcome(["UNOPPOSED"], { primaryDate }),
    );
    expect(result.success).toBe(false);
  });

  it("rejects the same candidate twice", () => {
    const body = petitionOutcome(["WON_PRIMARY", "LOST_PRIMARY"]);
    body.candidates[1]!.voterRecordId = body.candidates[0]!.voterRecordId;
    expect(recordPetitionOutcomeSchema.safeParse(body).success).toBe(false);
  });
});

describe("createMeetingSchema", () => {
  it("accepts a valid date and trims it", () => {
    const result = createMeetingSchema.safeParse({ meetingDate: " 2026-09-10 " });
    expect(result.success && result.data.meetingDate).toBe("2026-09-10");
  });

  it.each(["", "   ", "not-a-date"])("rejects meetingDate %j", (meetingDate) => {
    expect(createMeetingSchema.safeParse({ meetingDate }).success).toBe(false);
  });
});

describe("bulkDecisionSchema", () => {
  it("rejects an empty list and duplicate membership ids", () => {
    expect(bulkDecisionSchema.safeParse({ decisions: [] }).success).toBe(false);
    expect(
      bulkDecisionSchema.safeParse({
        decisions: [
          { membershipId: "m-1", decision: "confirm" },
          { membershipId: "m-1", decision: "reject" },
        ],
      }).success,
    ).toBe(false);
  });

  it("accepts distinct decisions", () => {
    expect(
      bulkDecisionSchema.safeParse({
        decisions: [
          { membershipId: "m-1", decision: "confirm" },
          { membershipId: "m-2", decision: "reject", rejectionNote: "Not eligible" },
        ],
      }).success,
    ).toBe(true);
  });
});

describe.each([
  ["assignJurisdictionSchema", assignJurisdictionSchema, { userId: "user-1" }],
  ["inviteJurisdictionSchema", inviteJurisdictionSchema, {}],
] as const)("%s", (_name, schema, extra) => {
  const base = { ...extra, cityTown: "BRIGHTON", termId: "term-1" };

  it("accepts a whole town (legDistrict omitted)", () => {
    const result = schema.safeParse(base);
    expect(result.success).toBe(true);
    expect(result.success && result.data.legDistrict).toBeUndefined();
  });

  it("accepts a positive legDistrict", () => {
    const result = schema.safeParse({ ...base, cityTown: "ROCHESTER", legDistrict: "17" });
    expect(result.success && result.data.legDistrict).toBe(17);
  });

  it.each([0, -1])("rejects legDistrict %d", (legDistrict) => {
    expect(schema.safeParse({ ...base, legDistrict }).success).toBe(false);
  });

  it("rejects a blank cityTown", () => {
    expect(schema.safeParse({ ...base, cityTown: "  " }).success).toBe(false);
  });
});

function issuePaths(result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) {
  return result.success ? [] : result.error!.issues.map((i) => String(i.path[0] ?? ""));
}

describe("handleCommitteeRequestDataSchema", () => {
  const base = { membershipId: "m-1" };

  it("accepts a reject without a meetingRecordId", () => {
    expect(
      handleCommitteeRequestDataSchema.safeParse({ ...base, acceptOrReject: "reject" }).success,
    ).toBe(true);
  });

  it("requires a meetingRecordId to accept, and trims it", () => {
    expect(
      handleCommitteeRequestDataSchema.safeParse({ ...base, acceptOrReject: "accept" }).success,
    ).toBe(false);
    const result = handleCommitteeRequestDataSchema.safeParse({
      ...base,
      acceptOrReject: "accept",
      meetingRecordId: " meeting-001 ",
    });
    expect(result.success && result.data.meetingRecordId).toBe("meeting-001");
  });

  it("accepts an override reason up to 500 characters and rejects a longer one", () => {
    const accept = { ...base, acceptOrReject: "accept", meetingRecordId: "meeting-001" };
    expect(
      handleCommitteeRequestDataSchema.safeParse({ ...accept, overrideReason: "EC approved" })
        .success,
    ).toBe(true);
    expect(
      handleCommitteeRequestDataSchema.safeParse({ ...accept, overrideReason: "x".repeat(501) })
        .success,
    ).toBe(false);
  });
});

describe("committeeRequestDataSchema legDistrict", () => {
  const base = { cityTown: "ROCHESTER", electionDistrict: 3, addMemberId: "NY000001" };

  it.each([0, -2])("rejects legDistrict %d", (legDistrict) => {
    expect(issuePaths(committeeRequestDataSchema.safeParse({ ...base, legDistrict }))).toContain(
      "legDistrict",
    );
  });

  it("accepts a positive legDistrict and a padded member id, trimmed", () => {
    const result = committeeRequestDataSchema.safeParse({
      ...base,
      legDistrict: "17",
      addMemberId: " NY000001 ",
    });
    expect(result.success && result.data.addMemberId).toBe("NY000001");
  });
});

describe("committeeDataSchema legDistrict", () => {
  it("accepts a string legDistrict", () => {
    const result = committeeDataSchema.safeParse({
      cityTown: "ROCHESTER",
      legDistrict: " 5 ",
      electionDistrict: 3,
      memberId: "NY000001",
    });
    expect(result.success && result.data.legDistrict).toBe(5);
  });

  it("rejects a blank string legDistrict", () => {
    const result = committeeDataSchema.safeParse({
      cityTown: "ROCHESTER",
      legDistrict: "  ",
      electionDistrict: 3,
      memberId: "NY000001",
    });
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ["legDistrict"],
        message: "Legislative District cannot be empty when provided",
      }),
    ]);
  });

  it("rejects legDistrict 0", () => {
    const result = committeeDataSchema.safeParse({
      cityTown: "ROCHESTER",
      legDistrict: 0,
      electionDistrict: 3,
      memberId: "NY000001",
    });
    expect(issuePaths(result)).toEqual(["legDistrict"]);
  });
});

describe("isValidMemberPhone digit bounds", () => {
  it("accepts 7 and 15 digits and rejects 6 and 16", () => {
    expect(isValidMemberPhone("555-0123")).toBe(true);
    expect(isValidMemberPhone("123456789012345")).toBe(true);
    expect(isValidMemberPhone("555-012")).toBe(false);
    expect(isValidMemberPhone("1234567890123456")).toBe(false);
  });
});
