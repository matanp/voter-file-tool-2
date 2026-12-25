import type { ZodError, ZodTypeAny } from "zod";
import {
  MEMBER_EMAIL_MESSAGE,
  MEMBER_PHONE_MESSAGE,
  committeeDataSchema,
  isValidMemberPhone,
  memberContactErrors,
  removeCommitteeDataSchema,
  reportExitDataSchema,
  resignCommitteeDataSchema,
  MEETING_NOTES_MAX,
  bulkDecisionSchema,
  createMeetingSchema,
  recordPetitionOutcomeSchema,
} from "~/lib/validations/committee";

const target = {
  cityTown: "Test City",
  legDistrict: 1,
  electionDistrict: 2,
  memberId: "voter-1",
};

const validRemove = { ...target, removalReason: "DECEASED" };
const validResign = {
  ...target,
  action: "RESIGN",
  resignationDateReceived: "2026-10-01",
  resignationMethod: "EMAIL",
};
const validExitResignation = {
  ...target,
  kind: "RESIGNATION",
  resignationDateReceived: "2026-10-01",
  resignationMethod: "MAIL",
};
const validExitRemoval = {
  ...target,
  kind: "REMOVAL",
  removalReason: "MOVED_OUT_OF_DISTRICT",
};

/** Parses body expecting a rejection and returns the first Zod issue; throws if it parses. */
function firstIssue(schema: ZodTypeAny, body: unknown) {
  const result = schema.safeParse(body);
  if (result.success) throw new Error("expected the payload to be rejected");
  const [issue] = result.error.issues;
  if (!issue) throw new Error("expected at least one issue");
  return issue;
}

describe.each([
  ["removeCommitteeDataSchema", removeCommitteeDataSchema, validRemove],
  ["resignCommitteeDataSchema", resignCommitteeDataSchema, validResign],
  [
    "reportExitDataSchema (resignation)",
    reportExitDataSchema,
    validExitResignation,
  ],
  ["reportExitDataSchema (removal)", reportExitDataSchema, validExitRemoval],
] as const)("%s: committee-member target", (_name, schema, valid) => {
  it("should accept the payload when all fields are valid", () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });

  it("should normalize the target fields when strings need trimming or coercion", () => {
    const result = schema.parse({
      ...valid,
      cityTown: "  Test City ",
      legDistrict: " 5 ",
      electionDistrict: "7",
      memberId: " voter-1 ",
    });
    expect(result).toMatchObject({
      cityTown: "Test City",
      legDistrict: 5,
      electionDistrict: 7,
      memberId: "voter-1",
    });
  });

  it("should preserve legDistrict when it is already a number", () => {
    expect(schema.parse({ ...valid, legDistrict: 3 }).legDistrict).toBe(3);
  });

  it("should accept the payload when legDistrict is omitted", () => {
    const { legDistrict: _omit, ...rest } = valid;
    const result = schema.parse(rest);
    expect(result.legDistrict).toBeUndefined();
  });

  it.each(["", "   "])(
    "should reject the payload when legDistrict is blank (%j)",
    (legDistrict) => {
      expect(firstIssue(schema, { ...valid, legDistrict })).toMatchObject({
        path: ["legDistrict"],
        message: "Legislative District cannot be empty when provided",
      });
    },
  );

  it.each([0, -1, "0"])(
    "should reject the payload when legDistrict is non-positive (%j)",
    (legDistrict) => {
      expect(firstIssue(schema, { ...valid, legDistrict })).toMatchObject({
        path: ["legDistrict"],
        message:
          "Legislative District must be a positive integer when provided",
      });
    },
  );

  it.each(["1.5", "abc"])(
    "should reject the payload when legDistrict is not a whole number (%j)",
    (legDistrict) => {
      expect(firstIssue(schema, { ...valid, legDistrict }).path).toEqual([
        "legDistrict",
      ]);
    },
  );

  it.each([null, true, false, [5], ["5"], {}])(
    "should reject the payload when legDistrict is neither a string nor a number (%j)",
    (legDistrict) => {
      expect(firstIssue(schema, { ...valid, legDistrict }).path).toEqual([
        "legDistrict",
      ]);
    },
  );

  it("should reject the payload when electionDistrict is missing", () => {
    const { electionDistrict: _omit, ...rest } = valid;
    expect(firstIssue(schema, rest).path).toEqual(["electionDistrict"]);
  });

  it.each([0, "x", null])(
    "should reject the payload when electionDistrict is invalid (%j)",
    (electionDistrict) => {
      expect(firstIssue(schema, { ...valid, electionDistrict }).path).toEqual([
        "electionDistrict",
      ]);
    },
  );

  it.each(["cityTown", "memberId"] as const)(
    "should reject the payload when %s is blank or missing",
    (field) => {
      expect(firstIssue(schema, { ...valid, [field]: "  " }).path).toEqual([
        field,
      ]);
      const { [field]: _omit, ...rest } = valid;
      expect(firstIssue(schema, rest).path).toEqual([field]);
    },
  );

  it("should reject the payload when it contains unknown keys", () => {
    expect(firstIssue(schema, { ...valid, extra: 1 }).code).toBe(
      "unrecognized_keys",
    );
  });
});

describe("removeCommitteeDataSchema", () => {
  it("should reject the payload when the removal reason is missing", () => {
    const { removalReason: _omit, ...rest } = validRemove;
    expect(firstIssue(removeCommitteeDataSchema, rest)).toMatchObject({
      path: ["removalReason"],
      message: "Removal reason is required",
    });
  });

  it("should require notes when the removal reason is Other", () => {
    const body = { ...validRemove, removalReason: "OTHER", removalNotes: "  " };
    expect(firstIssue(removeCommitteeDataSchema, body)).toMatchObject({
      path: ["removalNotes"],
      message: "Notes are required when reason is Other",
    });
    expect(
      removeCommitteeDataSchema.safeParse({ ...body, removalNotes: "Why" })
        .success,
    ).toBe(true);
  });

  it("should reject the payload when it contains resignation fields", () => {
    expect(
      firstIssue(removeCommitteeDataSchema, {
        ...validRemove,
        resignationMethod: "EMAIL",
      }).code,
    ).toBe("unrecognized_keys");
  });
});

describe("resignCommitteeDataSchema", () => {
  it("should reject the payload when the action is not RESIGN", () => {
    expect(
      firstIssue(resignCommitteeDataSchema, {
        ...validResign,
        action: "REMOVE",
      }).path,
    ).toEqual(["action"]);
    const { action: _omit, ...rest } = validResign;
    expect(firstIssue(resignCommitteeDataSchema, rest).path).toEqual([
      "action",
    ]);
  });

  it.each(["resignationDateReceived", "resignationMethod"] as const)(
    "should reject the payload when %s is missing",
    (field) => {
      const { [field]: _omit, ...rest } = validResign;
      expect(firstIssue(resignCommitteeDataSchema, rest).path).toEqual([field]);
    },
  );

  it("should reject the payload when the received date is invalid", () => {
    expect(
      firstIssue(resignCommitteeDataSchema, {
        ...validResign,
        resignationDateReceived: "not a date",
      }),
    ).toMatchObject({
      path: ["resignationDateReceived"],
      message: "Resignation date must be a valid date",
    });
  });

  it("should reject the payload when it contains a removal reason", () => {
    expect(
      firstIssue(resignCommitteeDataSchema, {
        ...validResign,
        removalReason: "OTHER",
      }).code,
    ).toBe("unrecognized_keys");
  });
});

describe("reportExitDataSchema", () => {
  it("should reject the payload when the exit kind is missing", () => {
    const { kind: _omit, ...rest } = validExitRemoval;
    expect(firstIssue(reportExitDataSchema, rest)).toMatchObject({
      path: ["kind"],
      message: "Choose resignation or removal",
    });
  });

  it("should require the date and method when the exit is a resignation", () => {
    const result = reportExitDataSchema.safeParse({
      ...target,
      kind: "RESIGNATION",
    });
    expect(result.success).toBe(false);
    expect(
      result.error?.issues.map(({ path, message }) => ({ path, message })),
    ).toEqual([
      {
        path: ["resignationDateReceived"],
        message: "Resignation date received is required",
      },
      {
        path: ["resignationMethod"],
        message: "How the resignation was received is required",
      },
    ]);
  });

  it("should reject the payload when a resignation date is invalid", () => {
    expect(
      firstIssue(reportExitDataSchema, {
        ...validExitResignation,
        resignationDateReceived: "not a date",
      }),
    ).toMatchObject({
      path: ["resignationDateReceived"],
      message: "Resignation date must be a valid date",
    });
  });

  it("should accept notes when the exit is a resignation", () => {
    expect(
      reportExitDataSchema.parse({
        ...validExitResignation,
        removalNotes: " Moved away ",
      }).removalNotes,
    ).toBe("Moved away");
  });

  it("should reject the payload when the removal reason is unknown", () => {
    expect(
      firstIssue(reportExitDataSchema, {
        ...validExitRemoval,
        removalReason: "FOO",
      }).path,
    ).toEqual(["removalReason"]);
  });

  it("should reject the payload when a resignation has a removal reason", () => {
    expect(
      firstIssue(reportExitDataSchema, {
        ...validExitResignation,
        removalReason: "OTHER",
      }),
    ).toMatchObject({
      path: ["removalReason"],
      message: "A resignation has no reason; use notes instead",
    });
  });

  it("should require a reason when the exit is a removal", () => {
    const { removalReason: _omit, ...rest } = validExitRemoval;
    expect(firstIssue(reportExitDataSchema, rest)).toMatchObject({
      path: ["removalReason"],
      message: "Reason is required",
    });
  });

  it.each([undefined, "   "])(
    "should require notes when a removal reason is Other (notes %j)",
    (removalNotes) => {
      const body = {
        ...validExitRemoval,
        removalReason: "OTHER",
        removalNotes,
      };
      expect(firstIssue(reportExitDataSchema, body)).toMatchObject({
        path: ["removalNotes"],
        message: "Notes are required when reason is Other",
      });
    },
  );

  it("should accept the payload when an Other removal has notes", () => {
    const body = { ...validExitRemoval, removalReason: "OTHER" };
    expect(
      reportExitDataSchema.safeParse({ ...body, removalNotes: "Why" }).success,
    ).toBe(true);
  });

  it("should reject the payload when a removal has resignation details", () => {
    expect(
      firstIssue(reportExitDataSchema, {
        ...validExitRemoval,
        resignationMethod: "EMAIL",
      }),
    ).toMatchObject({
      path: ["kind"],
      message: "Date received and method apply only to a resignation",
    });
  });
});

describe("member contact (SRS 2.1a)", () => {
  it.each(["585-555-0123", "(585) 555-0123", "+1 585.555.0123", "555-1234"])(
    "accepts phone %s",
    (phone) => {
      expect(isValidMemberPhone(phone)).toBe(true);
      expect(memberContactErrors({ email: "", phone })).toEqual({});
    },
  );

  it.each(["abc", "585-555-0123 ext 4", "123456", "1234567890123456"])(
    "rejects phone %s",
    (phone) => {
      expect(isValidMemberPhone(phone)).toBe(false);
    },
  );

  it("treats blank email and phone as not given", () => {
    expect(memberContactErrors({ email: "  ", phone: "  " })).toEqual({});
  });

  it("reports each invalid field with the endpoints' message", () => {
    expect(memberContactErrors({ email: "not-an-email", phone: "abc" })).toEqual({
      email: MEMBER_EMAIL_MESSAGE,
      phone: MEMBER_PHONE_MESSAGE,
    });
  });
});

describe("committeeDataSchema meetingRecordId", () => {
  it("accepts a trimmed meeting ID and leaves it out when not sent", () => {
    expect(
      committeeDataSchema.parse({ ...target, meetingRecordId: " meeting-1 " })
        .meetingRecordId,
    ).toBe("meeting-1");
    expect(committeeDataSchema.parse(target).meetingRecordId).toBeUndefined();
  });

  it("rejects a blank meeting ID", () => {
    expect(
      committeeDataSchema.safeParse({ ...target, meetingRecordId: "  " }).success,
    ).toBe(false);
  });
});

describe("messages people see from the admin tables", () => {
  const messages = (result: { error?: ZodError }) =>
    result.error?.issues.map(({ message }) => message);

  it("says how long meeting notes can be", () => {
    const result = createMeetingSchema.safeParse({
      meetingDate: "2026-06-23",
      notes: "x".repeat(MEETING_NOTES_MAX + 1),
    });
    expect(messages(result)).toEqual([
      "Meeting notes can be at most 2,000 characters",
    ]);
  });

  it("says how long a rejection note can be", () => {
    const decide = (rejectionNote: string) =>
      bulkDecisionSchema.safeParse({
        decisions: [{ membershipId: "m1", decision: "reject", rejectionNote }],
      });
    expect(decide("x".repeat(1000)).success).toBe(true);
    expect(messages(decide("x".repeat(1001)))).toEqual([
      "Rejection notes can be at most 1,000 characters",
    ]);
  });

  it.each([
    [-5, "Vote count can't be negative"],
    [1.5, "Vote count must be a whole number"],
    ["many", "Vote count must be a number"],
  ])("explains why a vote count of %j is refused", (voteCount, message) => {
    const result = recordPetitionOutcomeSchema.safeParse({
      committeeListId: 1,
      seatNumber: 1,
      primaryDate: "2026-06-23",
      candidates: [{ voterRecordId: "v1", voteCount, outcome: "UNOPPOSED" }],
    });
    expect(messages(result)).toEqual([message]);
  });
});
