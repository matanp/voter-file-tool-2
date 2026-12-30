import { z } from "zod";
// TS types below resolve after running `prisma migrate dev` or `prisma generate`.
import {
  MeetingType,
  MembershipStatus,
  ExitReportKind,
  type IneligibilityReason,
  MembershipType,
  PrivilegeLevel,
  RemovalReason,
  ResignationMethod,
} from "@prisma/client";
import {
  adminDateSchema,
  type CalendarDate,
  calendarDateSchema,
  firstFieldMessages,
} from "@voter-file-tool/shared-validators";
import type { PetitionOutcome } from "~/lib/committees/petitionResult";
import type { EligibilityWarning } from "~/lib/eligibility";
import {
  LETTER_CONTENT_TYPES,
  LETTER_MAX_BYTES,
  LETTER_SIZE_MESSAGE,
  LETTER_TYPE_MESSAGE,
  letterSummarySchema,
  stagedLetterSchema,
} from "~/lib/resignationLetter";

/** Typed shape of CommitteeMembership.submissionMetadata (leader request context). */
export type CommitteeMembershipSubmissionMetadata = {
  requestNotes?: string;
  /** SRS 2.1a — optional contact at time of submission; never written to VoterRecord. */
  email?: string;
  phone?: string;
  /** SRS §2.2 — Snapshot of eligibility warnings at add/request/accept time. */
  eligibilityWarnings?: EligibilityWarning[];
};

/** One pending Submission as the Meetings bulk screen lists it (Admin only). */
export type MeetingSubmission = {
  id: string;
  voterRecordId: string;
  voterRecord: {
    VRCNUM: string;
    firstName: string | null;
    lastName: string | null;
    middleInitial: string | null;
    suffixName: string | null;
  };
  committeeListId: number;
  committeeList: {
    id: number;
    cityTown: string;
    legDistrict: number;
    electionDistrict: number;
  };
  membershipType: string | null;
  submittedAt: string;
  requestNotes: string | null;
  /** Untyped snapshots taken at submission. */
  eligibilityWarnings: unknown[];
  /**
   * The member this candidate replaces: the ACTIVE row whose Exit Report is
   * paired with the Submission. Null for a plain add.
   */
  replaces: { voterRecordId: string; name: string } | null;
};

// SRS 2.1a — the optional member contact on add and requestAdd. The drawer
// checks the same rules before it lets the user continue (`memberContactErrors`).

export const MEMBER_EMAIL_MESSAGE = "Enter a valid email address, like name@example.com.";
export const MEMBER_PHONE_MESSAGE =
  "Enter a phone number using digits, spaces and ( ) + - . only, like 585-555-0123.";

/** Digits plus the usual phone punctuation; 7 to 15 digits (E.164 allows 15). */
export function isValidMemberPhone(value: string): boolean {
  if (!/^[\d\s()+.-]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15;
}

export const memberContactEmailSchema = z
  .string()
  .trim()
  .email(MEMBER_EMAIL_MESSAGE)
  .optional()
  .or(z.literal(""));

export const memberContactPhoneSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || isValidMemberPhone(v), MEMBER_PHONE_MESSAGE)
  .optional();

const memberContactSchema = z.object({
  email: memberContactEmailSchema,
  phone: memberContactPhoneSchema,
});

/** Field messages for a member contact, checked as the endpoints check it. */
export function memberContactErrors(contact: {
  email: string;
  phone: string;
}): { email?: string; phone?: string } {
  const result = memberContactSchema.safeParse({
    email: contact.email.trim(),
    phone: contact.phone.trim(),
  });
  if (result.success) return {};
  return firstFieldMessages(result.error.flatten().fieldErrors);
}

// Committee data validation schema
export const committeeDataSchema = z
  .object({
    cityTown: z.string().trim().min(1, "City/Town is required"),
    legDistrict: z
      .union([z.string(), z.number()])
      .optional()
      .refine(
        (val) =>
          val === undefined ||
          (typeof val === "string" ? val.trim() !== "" : true),
        {
          message: "Legislative District cannot be empty when provided",
        },
      )
      .transform((val) => {
        if (val === undefined) return undefined;
        if (typeof val === "string") return val.trim();
        return val.toString();
      })
      .pipe(
        z.coerce
          .number<string>()
          .int()
          .optional()
          .refine((val) => val === undefined || val > 0, {
            message:
              "Legislative District must be a positive integer when provided",
          }),
      ),
    electionDistrict: z.coerce
      .number()
      .int()
      .positive("Election District must be a positive integer"),
    memberId: z.string().trim().min(1, "Member ID is required"),
    membershipType: z.nativeEnum(MembershipType).optional(),
    // The meeting that appointed the member; the route rejects it for PETITIONED.
    meetingRecordId: z
      .string()
      .trim()
      .min(1, "Meeting Record ID cannot be empty when provided")
      .optional(),
    // SRS §2.1 — Admin override (honored only when user is Admin)
    forceAdd: z.boolean().optional(),
    overrideReason: z.string().trim().max(500).optional(),
    // SRS 2.1a — optional contact for this submission; stored in submissionMetadata only
    email: memberContactEmailSchema,
    phone: memberContactPhoneSchema,
  })
  .strict()
  .transform((data) => ({
    ...data,
    email: data.email === "" ? undefined : data.email,
    phone: data.phone === "" ? undefined : data.phone,
  }));

/**
 * An Exit Report's `exitReportedAt`, echoed back by the Admin's confirm or
 * reject so the write applies only to the report they saw (decision 14).
 */
const exitReportedAtToken = z
  .string()
  .datetime({ message: "exitReportedAt must be an ISO timestamp" });

/**
 * The committee and member that a removal, a resignation, or an Exit Report
 * targets. Each of those schemas extends this one and stays `.strict()`.
 * `legDistrict` may arrive as a number or a numeric string; a blank string is
 * rejected rather than read as "no district".
 */
const committeeMemberTargetSchema = z.object({
  cityTown: z.string().trim().min(1, "City/Town is required"),
  legDistrict: z
    .union([z.string(), z.number()])
    .optional()
    .refine(
      (val) =>
        val === undefined ||
        (typeof val === "string" ? val.trim() !== "" : true),
      { message: "Legislative District cannot be empty when provided" },
    )
    .transform((val) => {
      if (val === undefined) return undefined;
      if (typeof val === "string") return val.trim();
      return val.toString();
    })
    .pipe(
      z.coerce
        .number<string>()
        .int()
        .optional()
        .refine((val) => val === undefined || val > 0, {
          message:
            "Legislative District must be a positive integer when provided",
        }),
    ),
  electionDistrict: z.coerce
    .number()
    .int()
    .positive("Election District must be a positive integer"),
  memberId: z.string().trim().min(1, "Member ID is required"),
});

// SRS 2.5 — Remove committee member: removalReason required; removalNotes required when OTHER.
export const removeCommitteeDataSchema = committeeMemberTargetSchema
  .extend({
    removalReason: z.nativeEnum(RemovalReason, {
      error: () => ({ message: "Removal reason is required" }),
    }),
    removalNotes: z.string().trim().max(1000).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.removalReason === "OTHER" && (data.removalNotes ?? "").trim() === "") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Notes are required when reason is Other",
        path: ["removalNotes"],
      });
    }
  });

function requiredDate(requiredMessage: string) {
  return z.string().trim().min(1, requiredMessage).pipe(adminDateSchema);
}

const resignationDateSchema = requiredDate(
  "Resignation date received is required",
);

/**
 * SRS 2.3 / §6.5 — Record resignation (action RESIGN): the date received and
 * the method. A resignation has no reason (SRS §5 gives only removals one);
 * optional notes can say why.
 */
export const resignCommitteeDataSchema = committeeMemberTargetSchema
  .extend({
    action: z.literal("RESIGN"),
    resignationDateReceived: resignationDateSchema,
    resignationMethod: z.nativeEnum(ResignationMethod),
    removalNotes: z.string().trim().max(1000).optional(),
    /**
     * Optional (ticket 08): the Admin's own upload. Without one, a pending
     * resignation report's letter is kept.
     */
    letter: stagedLetterSchema.optional(),
  })
  .strict();

// Handle committee membership request data validation schema (SRS 1.2 — uses CommitteeMembership)
export const handleCommitteeRequestDataSchema = z
  .object({
    membershipId: z.string().min(1, "Membership ID is required"),
    acceptOrReject: z.enum(["accept", "reject"], {
      error: () => ({
        message: "Accept or reject must be either 'accept' or 'reject'",
      }),
    }),
    meetingRecordId: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v == null || v === "" ? undefined : v)),
    // SRS §2.1 — Admin override (accept path only; honored only when user is Admin)
    forceAdd: z.boolean().optional(),
    overrideReason: z.string().trim().max(500).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.acceptOrReject === "accept" && !data.meetingRecordId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "meetingRecordId is required when accepting a membership request",
        path: ["meetingRecordId"],
      });
    }
  });

// Update LTED weight (SRS 1.4)
export const updateLtedWeightSchema = z
  .object({
    committeeListId: z.coerce.number().int().positive(),
    ltedWeight: z
      .number("LTED weight must be a finite number")
      .nonnegative("LTED weight must be non-negative")
      .nullable(),
  })
  .strict();

// SRS 2.6 — A committee's petition result (Admin). One result covers every seat: the Admin
// enters the candidates and their votes, and `decidePetitionOutcomes` works out who won.
const petitionResultShape = {
  committeeListId: z.coerce.number().int().positive(),
  primaryDate: requiredDate("Primary date is required"),
};
const petitionCandidateShape = {
  voterRecordId: z.string().trim().min(1, "Voter record ID is required"),
  voteCount: z.coerce
    .number("Vote count must be a number")
    .int("Vote count must be a whole number")
    .nonnegative("Vote count can't be negative")
    .max(1_000_000, "Vote count is too large")
    .optional(),
};
const uniqueCandidates = (candidates: { voterRecordId: string }[]) =>
  new Set(candidates.map((c) => c.voterRecordId)).size === candidates.length;
const DUPLICATE_CANDIDATE = "The same Voter ID is entered twice";

const petitionCandidatesSchema = z
  .array(z.object(petitionCandidateShape).strict())
  .min(1, "At least one candidate is required")
  .refine(uniqueCandidates, DUPLICATE_CANDIDATE);

export const previewPetitionResultSchema = z
  .object({ ...petitionResultShape, candidates: petitionCandidatesSchema })
  .strict();

export const recordPetitionResultSchema = z
  .object({
    ...petitionResultShape,
    candidates: z
      .array(
        z
          .object({
            ...petitionCandidateShape,
            /** Why to seat a winner the eligibility rules refuse. Kept in the audit row. */
            overrideReason: z.string().trim().min(1).max(1000).optional(),
          })
          .strict(),
      )
      .min(1, "At least one candidate is required")
      .refine(uniqueCandidates, DUPLICATE_CANDIDATE),
    /** From the preview the Admin confirmed. A committee that changed since is refused. */
    previewToken: z.string().min(1),
  })
  .strict();

export const correctPetitionResultSchema = previewPetitionResultSchema;

export const reopenPetitionResultSchema = z
  .object({
    committeeListId: petitionResultShape.committeeListId,
    reason: z.string().trim().min(1, "Say why").max(1000),
  })
  .strict();

export const petitionResultQuerySchema = z.object({
  committeeListId: petitionResultShape.committeeListId,
});

export type PreviewPetitionResultData = z.infer<typeof previewPetitionResultSchema>;
export type RecordPetitionResultData = z.infer<typeof recordPetitionResultSchema>;
export type ReopenPetitionResultData = z.infer<typeof reopenPetitionResultSchema>;

type MembershipPlace = { status: MembershipStatus; seatNumber: number | null };

/** What recording a result would do, for the confirm dialog. */
export type PetitionResultPreview = {
  previewToken: string;
  candidates: Array<{
    voterRecordId: string;
    name: string;
    party: string | null;
    electionDistrict: number | null;
    voteCount: number | null;
    outcome: PetitionOutcome;
    /** Their row on this committee today, or null if they have none. */
    current: MembershipPlace | null;
    /** The seat a winner gets. */
    seatNumber: number | null;
    /** Rules a new winner fails that a typed reason can override. */
    overridable: IneligibilityReason[];
    /** Rules a new winner fails that nothing overrides. */
    blocked: IneligibilityReason[];
  }>;
  tiedSeats: number[];
  /** Seats that stop counting as petitioned, because the winner who petitioned for them moved. */
  unmarkedSeats: number[];
  /** Members who aren't in the result and keep their seats. */
  staying: Array<{ name: string; seatNumber: number | null }>;
};

/** `GET /api/admin/petition-outcomes`: who is on the committee, and its recorded result. */
export type PetitionResultDetail = {
  members: Array<{
    voterRecordId: string;
    name: string;
    seatNumber: number | null;
  }>;
  result: RecordedPetitionResult | null;
};

export type RecordedPetitionResult = {
  /** Null, with no candidates, for a result recorded before the app kept enough to show it. */
  primaryDate: CalendarDate | null;
  candidates: Array<{
    voterRecordId: string;
    name: string;
    voteCount: number | null;
    outcome: PetitionOutcome;
    seatNumber: number | null;
    /** Where reopening puts them; null when it leaves them off the committee's records. */
    beforeResult: MembershipPlace | null;
  }>;
  tiedSeats: number[];
  /** Why the result can't be reopened now, or null when it can. */
  reopenBlocked: string | null;
};

// --- Exit Reports (leader-feedback-2026-11 ticket 01) ---------------------------

/**
 * A Leader (RequestAccess and above) reports that a member resigned or should
 * be removed. Keyed like `removeCommitteeDataSchema`. An Admin confirms the
 * report exactly as filed, so it must already hold what the recorded exit
 * needs:
 *
 * - a resignation: the date received and the method (SRS §6.5), and no reason;
 * - a removal: a reason, notes for Other, and no resignation details.
 */
const exitReportFieldsShape = {
  kind: z.nativeEnum(ExitReportKind, {
    error: () => ({ message: "Choose resignation or removal" }),
  }),
  removalReason: z.nativeEnum(RemovalReason).optional(),
  removalNotes: z.string().trim().max(1000).optional(),
  resignationDateReceived: resignationDateSchema.optional(),
  resignationMethod: z.nativeEnum(ResignationMethod).optional(),
};

/** The exit fields `reportExitDataSchema` / `replacementExitReportSchema` accept. */
export type ExitReportFields = z.infer<z.ZodObject<typeof exitReportFieldsShape>>;

/** Requires the chosen kind's details and rejects the other kind's fields. */
function refineExitReportFields(data: ExitReportFields, ctx: z.RefinementCtx) {
  if (data.kind === "RESIGNATION") {
    if (data.resignationDateReceived === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Resignation date received is required",
        path: ["resignationDateReceived"],
      });
    }
    if (data.resignationMethod === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "How the resignation was received is required",
        path: ["resignationMethod"],
      });
    }
    if (data.removalReason !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A resignation has no reason; use notes instead",
        path: ["removalReason"],
      });
    }
    return;
  }
  if (data.removalReason === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Reason is required",
      path: ["removalReason"],
    });
  } else if (data.removalReason === "OTHER" && (data.removalNotes ?? "") === "") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Notes are required when reason is Other",
      path: ["removalNotes"],
    });
  }
  if (
    data.resignationDateReceived !== undefined ||
    data.resignationMethod !== undefined
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Date received and method apply only to a resignation",
      path: ["kind"],
    });
  }
}

export const reportExitDataSchema = committeeMemberTargetSchema
  .extend({
    ...exitReportFieldsShape,
    /** Optional, resignations only (ticket 08): a letter PUT to staging. */
    letter: stagedLetterSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.kind === "REMOVAL" && data.letter !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Only a resignation can have a letter attached",
        path: ["letter"],
      });
    }
    refineExitReportFields(data, ctx);
  });

/**
 * The outgoing member's exit on a replacement request (ticket 09): the same
 * fields and rules as a standalone report, without the target (the request's
 * `removeMemberId` names the member).
 */
export const replacementExitReportSchema = z
  .object(exitReportFieldsShape)
  .strict()
  .superRefine(refineExitReportFields);

export const REPLACEMENT_NEEDS_OUTGOING_EXIT_MESSAGE =
  "A replacement needs the outgoing member's exit: whether they resigned or should be removed";

/**
 * A replacement must say how the outgoing member leaves: a new exit, or the
 * pending report the requester saw. The request schema's refine and the
 * route's runtime check both use this.
 */
export function replacementCarriesOutgoingExit(data: {
  exitReport?: unknown;
  existingExitReportedAt?: unknown;
}): boolean {
  return (
    data.exitReport !== undefined || data.existingExitReportedAt !== undefined
  );
}

// Leader request (SRS 1.2 — a Submission; with removeMemberId, a replacement).
export const committeeRequestDataSchema = z
  .object({
    cityTown: z.string().trim().min(1, "City/Town is required"),
    legDistrict: z.coerce
      .number()
      .int()
      .optional()
      .refine((val) => val === undefined || val > 0, {
        message:
          "Legislative District must be a positive integer when provided",
      }),
    electionDistrict: z.coerce
      .number()
      .int()
      .positive("Election District must be a positive integer"),
    addMemberId: z
      .string()
      .trim()
      .nullable()
      .optional()
      .transform((v) => (v == null || v === "" ? undefined : v)),
    removeMemberId: z
      .string()
      .trim()
      .nullable()
      .optional()
      .transform((v) => (v == null || v === "" ? undefined : v)),
    requestNotes: z
      .string()
      .trim()
      .max(1000, "Notes must be 1000 characters or fewer")
      .optional(),
    // SRS §2.1 — Admin override (honored only when user is Admin)
    forceAdd: z.boolean().optional(),
    overrideReason: z.string().trim().max(500).optional(),
    // SRS 2.1a — optional contact for this submission; stored in submissionMetadata only
    email: memberContactEmailSchema,
    phone: memberContactPhoneSchema,
    /**
     * Replacement only (ticket 09): the outgoing member's exit, filed as an
     * Exit Report paired with this Submission.
     */
    exitReport: replacementExitReportSchema.optional(),
    /**
     * Replacement only: the outgoing member's pending report the requester
     * saw. The replacement pairs with it instead of filing a second one; with
     * `exitReport`, it also rewrites that report's fields.
     */
    existingExitReportedAt: exitReportedAtToken.optional(),
  })
  .strict()
  .transform((data) => ({
    ...data,
    email: data.email === "" ? undefined : data.email,
    phone: data.phone === "" ? undefined : data.phone,
  }))
  .refine(
    (data) => Boolean(data.addMemberId?.trim()),
    {
      message:
        "addMemberId is required; remove-only requests should contact an administrator",
    },
  )
  .refine(
    (data) =>
      data.removeMemberId !== undefined ||
      (data.exitReport === undefined &&
        data.existingExitReportedAt === undefined),
    {
      message: "An exit report is only for a replacement",
      path: ["exitReport"],
    },
  )
  .refine(
    (data) =>
      data.removeMemberId === undefined || replacementCarriesOutgoingExit(data),
    {
      message: REPLACEMENT_NEEDS_OUTGOING_EXIT_MESSAGE,
      path: ["exitReport"],
    },
  );


/** Admin rejects the pending Exit Report they saw; the note is optional. */
export const rejectExitReportSchema = z
  .object({
    membershipId: z.string().trim().min(1, "membershipId is required"),
    exitReportedAt: exitReportedAtToken,
    note: z.string().trim().max(1000).optional(),
  })
  .strict();

/** Admin confirms the pending Exit Report they saw, exactly as reported; the note is optional. */
export const confirmExitReportSchema = z
  .object({
    membershipId: z.string().trim().min(1, "membershipId is required"),
    exitReportedAt: exitReportedAtToken,
    note: z.string().trim().max(1000).optional(),
  })
  .strict();

/** `GET /api/committee/exit-instructions`: only the Admin-set text. */
export const exitInstructionsResponseSchema = z.object({
  text: z.string().nullable(),
});

export type ExitInstructionsResponse = z.infer<
  typeof exitInstructionsResponseSchema
>;

// Type exports derived from schemas
export type CommitteeData = z.infer<typeof committeeDataSchema>;
export type RemoveCommitteeData = z.infer<typeof removeCommitteeDataSchema>;
export type ResignCommitteeData = z.infer<typeof resignCommitteeDataSchema>;

// ---------------------------------------------------------------------------
// SRS 2.4 — Meeting Record + Bulk Decision schemas
// ---------------------------------------------------------------------------

/** The longest meeting notes `createMeetingSchema` accepts. */
export const MEETING_NOTES_MAX = 2000;

export const createMeetingSchema = z
  .object({
    meetingDate: requiredDate("Meeting date is required"),
    meetingType: z.nativeEnum(MeetingType).optional(),
    notes: z
      .string()
      .trim()
      .max(MEETING_NOTES_MAX, "Meeting notes can be at most 2,000 characters")
      .optional(),
  })
  .strict();

export type CreateMeetingData = z.infer<typeof createMeetingSchema>;

export const bulkDecisionSchema = z
  .object({
    decisions: z
      .array(
        z.object({
          membershipId: z.string().trim().min(1, "Membership ID is required"),
          decision: z.enum(["confirm", "reject"]),
          rejectionNote: z
            .string()
            .trim()
            .max(1000, "Rejection notes can be at most 1,000 characters")
            .optional(),
        }),
      )
      .min(1, "At least one decision is required"),
  })
  .strict()
  .superRefine((data, ctx) => {
    const ids = data.decisions.map((d) => d.membershipId);
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Duplicate membershipId in decisions",
          path: ["decisions"],
        });
        return;
      }
      seen.add(id);
    }
  });

// SRS 3.1 — Assign jurisdiction (POST body)
export const assignJurisdictionSchema = z
  .object({
    userId: z.string().trim().min(1, "userId is required"),
    cityTown: z.string().trim().min(1, "cityTown is required"),
    legDistrict: z.coerce
      .number()
      .int()
      .optional()
      .refine((val) => val === undefined || val > 0, {
        message: "Legislative District must be a positive integer when provided",
      }),
    termId: z.string().trim().min(1, "termId is required"),
  })
  .strict();

// SRS 3.1 — A single jurisdiction captured at Leader invite time (no userId yet —
// the user does not exist until they accept the invite and sign in for the first time).
export const inviteJurisdictionSchema = z
  .object({
    cityTown: z.string().trim().min(1, "cityTown is required"),
    legDistrict: z.coerce
      .number()
      .int()
      .optional()
      .refine((val) => val === undefined || val > 0, {
        message: "Legislative District must be a positive integer when provided",
      }),
    termId: z.string().trim().min(1, "termId is required"),
  })
  .strict();

// SRS 3.1 — List jurisdictions query (GET ?userId=&termId=). Requires at least one filter.
export const listJurisdictionsQuerySchema = z
  .object({
    userId: z.string().trim().min(1).optional(),
    termId: z.string().trim().min(1).optional(),
  })
  .strict()
  .refine((q) => q.userId != null || q.termId != null, {
    message: "At least one of userId or termId is required",
  });

// ---------------------------------------------------------------------------
// Committee Roster View — seat roster + grid read model (GET /api/committee/roster)
// See docs/COMMITTEE_ROSTER_VIEW.md and
// docs/SRS/COMMITTEES_WORKSPACE_UI_IMPLEMENTATION_PLAN.md §5 "Grid".
// ---------------------------------------------------------------------------

/** City whose committees span multiple legislative districts; legDistrict is required. */
export const ROCHESTER_CITY = "ROCHESTER";

/** Page size when `limit` is omitted. Sized so a single town fits in one page. */
export const ROSTER_DEFAULT_LIMIT = 200;
/**
 * Hard ceiling on `limit`; larger values are rejected with 400. Above a whole
 * county's committees (659 in 2026), so the workspace grid loads in one request.
 */
export const ROSTER_MAX_LIMIT = 1000;

/** Empty string → undefined so `?legDistrict=` behaves like an omitted param. */
const emptyToUndefined = (v: string) => (v === "" ? undefined : v);

/** Optional positive-integer query param (arrives as a string). */
function positiveIntQueryParam(message: string) {
  return z
    .string()
    .trim()
    .transform(emptyToUndefined)
    .optional()
    .refine(
      (val) => {
        if (val === undefined) return true;
        const parsed = Number(val);
        return Number.isInteger(parsed) && parsed > 0;
      },
      { message },
    )
    .transform((val) => (val === undefined ? undefined : Number(val)));
}

/**
 * Roster query params.
 *
 * - `cityTown` optional: omitted → every committee in the caller's scope
 *   (all towns for Admin; the caller's jurisdictions for Leader).
 * - `legDistrict` required only when `cityTown` is Rochester.
 * - `cursor` is the `committeeListId` of the last rollup on the previous page
 *   (echoed back as `nextCursor`); `limit` is the page size.
 * - `includeRows=false` omits per-seat `rows` (grid mode).
 */
export const rosterQuerySchema = z
  .object({
    cityTown: z.string().trim().transform(emptyToUndefined).optional(),
    legDistrict: positiveIntQueryParam(
      "Legislative District must be a positive integer when provided",
    ),
    cursor: positiveIntQueryParam(
      "cursor must be a positive integer when provided",
    ),
    limit: positiveIntQueryParam("limit must be a positive integer when provided")
      .refine((val) => val === undefined || val <= ROSTER_MAX_LIMIT, {
        message: `limit must be at most ${String(ROSTER_MAX_LIMIT)}`,
      })
      .transform((val) => val ?? ROSTER_DEFAULT_LIMIT),
    includeRows: z
      .string()
      .trim()
      .transform(emptyToUndefined)
      .optional()
      .refine((val) => val === undefined || val === "true" || val === "false", {
        message: "includeRows must be true or false when provided",
      })
      .transform((val) => val !== "false"),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.cityTown !== undefined &&
      data.cityTown.toUpperCase() === ROCHESTER_CITY &&
      data.legDistrict === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Legislative District is required for Rochester",
        path: ["legDistrict"],
      });
    }
  });

/** Present iff Admin (the policy is `canSeeMemberContact` in `api/lib/committeeRead.ts`). */
export const rosterContactSchema = z.object({
  email: z.string().nullable(),
  phone: z.string().nullable(),
});

export type RosterContact = z.infer<typeof rosterContactSchema>;

/** What everyone in scope sees of a pending Exit Report. */
export const pendingExitReportSummarySchema = z.object({
  kind: z.nativeEnum(ExitReportKind),
  /** `exitReportedAt`, ISO. */
  reportedAt: z.string(),
});

/** One row per seat (occupied or vacant) plus extra rows for unassigned members. */
export const seatRosterRowSchema = z.object({
  committeeListId: z.number().int(),
  cityTown: z.string(),
  legDistrict: z.number().int(),
  electionDistrict: z.number().int(),
  /** null only for unassigned rows */
  seatNumber: z.number().int().nullable(),
  isPetitioned: z.boolean(),
  /** Decimal serialized */
  weight: z.string().nullable(),
  unassigned: z.boolean().optional(),
  /** vacant AND isPetitioned */
  petitionedVacant: z.boolean().optional(),
  occupant: z
    .object({
      VRCNUM: z.string(),
      firstName: z.string(),
      middleInitial: z.string().nullable(),
      lastName: z.string(),
      suffixName: z.string().nullable(),
      membershipType: z.nativeEnum(MembershipType).nullable(),
      /**
       * Present while a Leader's Exit Report on this member awaits Admin
       * review ("Exit reported – pending"). The member is still ACTIVE.
       */
      pendingExitReport: pendingExitReportSummarySchema.optional(),
    })
    .nullable(),
  contact: rosterContactSchema.optional(),
});

export type SeatRosterRow = z.infer<typeof seatRosterRowSchema>;

/**
 * Per-committee (ED) rollup — one grid row. Carries both `committeeListId`
 * and the composite key `(cityTown, legDistrict, electionDistrict)` so action
 * adapters can call the composite-keyed mutation endpoints without a lookup
 * (plan §3.11).
 */
export const edRollupSchema = z.object({
  committeeListId: z.number().int(),
  cityTown: z.string(),
  legDistrict: z.number().int(),
  electionDistrict: z.number().int(),
  /** seats OCCUPIED (distinct seatNumbers with an active occupant) */
  filled: z.number().int(),
  totalSeats: z.number().int(),
  /** active members with no seatNumber (not counted in `filled`) */
  unassignedCount: z.number().int(),
  /** SUBMITTED memberships plus pending Exit Reports in the active term */
  pendingCount: z.number().int(),
  designationWeight: z.number().nullable(),
  /** petitioned seats lacking weight — render "—" */
  missingWeightSeatNumbers: z.array(z.number().int()),
});

export type EdRollup = z.infer<typeof edRollupSchema>;

/** Scope-wide totals: every committee matching the request, not just the page. */
export const rosterSummarySchema = z.object({
  totalSeats: z.number().int(),
  /** seats OCCUPIED, not active-member count */
  filled: z.number().int(),
  /** open seats */
  vacant: z.number().int(),
  edCount: z.number().int(),
  /** active members with no seat */
  unassignedCount: z.number().int(),
  /** SUBMITTED memberships plus pending Exit Reports */
  pendingCount: z.number().int(),
  /** ACTIVE memberships (seated + unassigned) */
  activeMemberCount: z.number().int(),
});

export type RosterSummary = z.infer<typeof rosterSummarySchema>;

/** Filter values available in the caller's base scope (before `cityTown`/`legDistrict` narrowing). */
export const rosterFiltersSchema = z.object({
  towns: z.array(z.string()),
  legDistricts: z.array(
    z.object({ cityTown: z.string(), legDistrict: z.number().int() }),
  ),
});

export type RosterFilters = z.infer<typeof rosterFiltersSchema>;

export const rosterResponseSchema = z.object({
  scope: z.object({
    cityTown: z.string().optional(),
    legDistrict: z.number().int().optional(),
  }),
  filters: rosterFiltersSchema,
  /** Omitted when `includeRows=false`. */
  rows: z.array(seatRosterRowSchema).optional(),
  /** One page of rollups, ordered by (cityTown, legDistrict, electionDistrict). */
  edRollups: z.array(edRollupSchema),
  summary: rosterSummarySchema,
  /** `committeeListId` to pass as `cursor` for the next page; null on the last page. */
  nextCursor: z.number().int().nullable(),
});

export type RosterResponse = z.infer<typeof rosterResponseSchema>;

// ---------------------------------------------------------------------------
// Committee detail — GET /api/committee/[committeeListId]/detail
// See docs/SRS/COMMITTEES_WORKSPACE_UI_IMPLEMENTATION_PLAN.md §5 "Detail" and
// .scratch/committees-workspace/history-inventory.md §4 (history shape).
// ---------------------------------------------------------------------------

/** Route params: the `[committeeListId]` path segment arrives as a string. */
export const committeeDetailParamsSchema = z
  .object({
    committeeListId: z
      .string()
      .trim()
      .regex(/^\d+$/, "committeeListId must be a positive integer")
      .transform(Number)
      .pipe(z.number().int().positive("committeeListId must be a positive integer")),
  })
  .strict();

/** How many history events the detail response carries; `hasMore` flags overflow. */
export const COMMITTEE_DETAIL_HISTORY_LIMIT = 50;

/** SRS 2.7 — per-seat designation-weight breakdown (shared-prisma `DesignationWeightResult`). */
export const designationWeightSummarySchema = z.object({
  totalWeight: z.number(),
  totalContributingSeats: z.number().int(),
  seats: z.array(
    z.object({
      seatNumber: z.number().int(),
      isPetitioned: z.boolean(),
      isOccupied: z.boolean(),
      occupantMembershipType: z.nativeEnum(MembershipType).nullable(),
      seatWeight: z.number().nullable(),
      contributes: z.boolean(),
      contributionWeight: z.number(),
    }),
  ),
  missingWeightSeatNumbers: z.array(z.number().int()),
});

export type DesignationWeightSummary = z.infer<
  typeof designationWeightSummarySchema
>;

/** A voter named in a detail response: VRCNUM + name (Leader-visible, like roster occupants). */
const detailVoterSchema = z.object({
  voterRecordId: z.string(),
  firstName: z.string(),
  middleInitial: z.string().nullable(),
  lastName: z.string(),
  suffixName: z.string().nullable(),
});

/**
 * A Leader's pending Exit Report on an ACTIVE member. Leaders in jurisdiction
 * see whom it is about, the kind, and when; the reporter's identity, the
 * reason, notes, and resignation details are Admin-only (like a Submission's
 * notes and the history's exit reasons).
 */
export const pendingExitReportSchema = detailVoterSchema.extend({
  membershipId: z.string(),
  seatNumber: z.number().int().nullable(),
  kind: z.nativeEnum(ExitReportKind),
  /**
   * `exitReportedAt`, ISO, at full precision. The Admin's confirm / reject
   * echoes it back so the write applies only to this report.
   */
  reportedAt: z.string(),
  /** true when the caller filed it. */
  isOwnReport: z.boolean(),
  /**
   * false for a report filed before its kind's details were required
   * (SRS §6.5): it can't be confirmed, or accepted with a replacement, as it
   * stands. A replacement must rewrite it instead of pairing with it as is.
   */
  complete: z.boolean(),
  /**
   * The pending candidate this report is the outgoing half of (a
   * replacement), or null for a standalone report. Leader-visible, like a
   * Submission's `replacementFor`.
   */
  replacement: detailVoterSchema
    .extend({ membershipId: z.string() })
    .nullable(),
  /** Admin only. */
  reportedBy: z.object({ id: z.string(), name: z.string().nullable() }).optional(),
  /** Admin only. */
  removalReason: z.nativeEnum(RemovalReason).nullable().optional(),
  /** Admin only. */
  removalNotes: z.string().nullable().optional(),
  /** Admin only; resignations only, when the Leader knew it. */
  resignationDateReceived: calendarDateSchema.nullable().optional(),
  /** Admin only. */
  resignationMethod: z.nativeEnum(ResignationMethod).nullable().optional(),
  /**
   * The attached Resignation Letter, or null. Everyone who sees the report
   * may open it while it is pending (ticket 08 decision 4).
   */
  letter: letterSummarySchema.nullable(),
});

export type PendingExitReport = z.infer<typeof pendingExitReportSchema>;

// --- Resignation Letters (leader-feedback-2026-11 ticket 08) ---------------------

/**
 * The file a letter upload declares; the server checks the real bytes at
 * submit. The file's name travels with the submit (`stagedLetterSchema`).
 */
const letterFileFields = {
  contentType: z.enum(LETTER_CONTENT_TYPES, {
    error: () => ({ message: LETTER_TYPE_MESSAGE }),
  }),
  size: z
    .number()
    .int()
    .positive("The file is empty")
    .max(LETTER_MAX_BYTES, LETTER_SIZE_MESSAGE),
};

/** A letter upload for a current member, keyed like the roster's actions. */
export const letterUploadSchema = committeeMemberTargetSchema
  .extend(letterFileFields)
  .strict();

export type LetterUploadRequest = z.input<typeof letterUploadSchema>;

/** `GET /api/committee/resignation-letter` query. */
export const letterViewQuerySchema = z
  .object({
    membershipId: z.string().trim().min(1),
    /** `1`: redirect to the URL instead of returning it, for a plain link. */
    redirect: z.literal("1").optional(),
  })
  .strict();

/**
 * A SUBMITTED membership awaiting review. Leaders in jurisdiction see who was
 * submitted, when, and whom they would replace; the submitter's identity,
 * request notes, eligibility warnings and contact are Admin-only.
 */
export const pendingMembershipSchema = detailVoterSchema.extend({
  membershipId: z.string(),
  submittedAt: z.string(),
  /** true when the caller is the submitter (Leaders can recognise their own requests). */
  isOwnSubmission: z.boolean(),
  /**
   * The member a replacement takes the place of: the ACTIVE row whose Exit
   * Report is paired with this Submission. Null for a plain add.
   */
  replacementFor: detailVoterSchema.nullable(),
  /**
   * The paired Exit Report on `replacementFor` (ticket 09), so the Pending tab
   * shows a replacement as one item. The report also appears in
   * `pendingExitReports`, with `replacement` naming this Submission.
   */
  replacementExitReport: pendingExitReportSchema.nullable(),
  /** Admin only. */
  submittedBy: z.object({ id: z.string(), name: z.string().nullable() }).optional(),
  /** Admin only — free text entered by the requester. */
  requestNotes: z.string().optional(),
  /** Admin only — SRS §2.2 warning snapshot at submission time. */
  eligibilityWarnings: z.array(z.unknown()).optional(),
  /** Admin only — `submissionMetadata` contact, falling back to the voter record. */
  contact: rosterContactSchema.optional(),
});

export type PendingMembership = z.infer<typeof pendingMembershipSchema>;

/** SRS 2.6 — one petition candidate in the committee detail's `petitionContext` (Admin-only). */
export const petitionOutcomeContextSchema = z.object({
  id: z.string(),
  voterRecordId: z.string(),
  voter: z
    .object({
      VRCNUM: z.string(),
      firstName: z.string().nullable(),
      middleInitial: z.string().nullable(),
      lastName: z.string().nullable(),
      suffixName: z.string().nullable(),
    })
    .nullable(),
  seatNumber: z.number().int().nullable(),
  petitionSeatNumber: z.number().int().nullable(),
  /** Outcome (ACTIVE / PETITIONED_LOST / PETITIONED_TIE), or the current status if the member since left. */
  status: z.nativeEnum(MembershipStatus),
  petitionPrimaryDate: calendarDateSchema.nullable(),
  petitionVoteCount: z.number().int().nullable(),
});

export type PetitionOutcomeContext = z.infer<typeof petitionOutcomeContextSchema>;

// --- History (inventory §4) --------------------------------------------------

/** Who acted. Role for every reader; the staff member's name is Admin-only. */
export const historyActorSchema = z.object({
  role: z.nativeEnum(PrivilegeLevel),
  name: z.string().nullable().optional(),
});

/** Whom the event is about. Name at jurisdiction scope (roster policy); id Admin-only. */
export const historyMemberSchema = z.object({
  name: z.string(),
  seatNumber: z.number().int().nullable(),
  voterRecordId: z.string().optional(),
});

/** Present only when the event's `meetingRecordId` resolved; `notes` Admin-only. */
export const historyMeetingSchema = z.object({
  id: z.string(),
  meetingDate: calendarDateSchema,
  meetingType: z.nativeEnum(MeetingType),
  notes: z.string().nullable().optional(),
});

/**
 * Provenance, from `AuditLog.metadata.source`; "meeting" when the event carries
 * a meeting; "manual" when absent; "other" for a source value this build does
 * not know, or one withheld from the reader ("petition_outcome" is Admin-only;
 * a Leader sees a petition-win activation with source "other").
 */
export const historySourceSchema = z.enum([
  "manual",
  "meeting",
  "petition_outcome",
  "bulk_import_sync",
  "boe_flagging",
  "discrepancy_accept",
  "discrepancy_undo",
  /** An Admin confirmed a Leader's Exit Report. */
  "exit_report",
  "other",
]);

export type HistorySource = z.infer<typeof historySourceSchema>;

const historyEventBase = {
  /** AuditLog.id */
  id: z.string(),
  /** AuditLog.timestamp, ISO */
  at: z.string(),
  actor: historyActorSchema,
  member: historyMemberSchema,
  source: historySourceSchema,
};

/**
 * One membership-history event. Fields marked Admin-only are omitted (not
 * nulled) for Leaders; see the privilege matrix in the history inventory §4.
 */
export const historyEventSchema = z.discriminatedUnion("kind", [
  z.object({
    ...historyEventBase,
    kind: z.literal("submitted"),
    /** Admin only. */
    requestNotes: z.string().optional(),
    /** Admin only — the member this submission intends to replace. */
    replacementFor: historyMemberSchema.optional(),
  }),
  z.object({
    ...historyEventBase,
    kind: z.literal("rejected"),
    meeting: historyMeetingSchema.optional(),
    /** Admin only. */
    rejectionNote: z.string().nullable().optional(),
    /** Admin only — set when the system rejected for capacity, not a person. */
    systemReason: z.literal("capacity").optional(),
  }),
  z.object({
    ...historyEventBase,
    kind: z.literal("confirmed"),
    /** Always written on accept; optional only because a MeetingRecord could be missing. */
    meeting: historyMeetingSchema.optional(),
    membershipType: z.nativeEnum(MembershipType).nullable(),
  }),
  z.object({
    ...historyEventBase,
    kind: z.literal("activated"),
    /** Set when an Admin's direct add named the appointing meeting. */
    meeting: historyMeetingSchema.optional(),
    membershipType: z.nativeEnum(MembershipType).nullable().optional(),
    /** Admin only. */
    overrideReason: z.string().optional(),
    /** Admin only. */
    eligibilityWarnings: z.array(z.unknown()).optional(),
  }),
  z.object({
    ...historyEventBase,
    kind: z.literal("resigned"),
    /** `resignationDateReceived`. */
    effectiveDate: calendarDateSchema.optional(),
    /**
     * Admin only, on the newest resignation of a membership that is still
     * RESIGNED and has a Resignation Letter: the letter to link to.
     */
    letter: z
      .object({ membershipId: z.string(), fileName: z.string() })
      .optional(),
    /** Admin only. */
    method: z.nativeEnum(ResignationMethod).optional(),
    /** Admin only. */
    reason: z.nativeEnum(RemovalReason).optional(),
    /** Admin only. */
    notes: z.string().optional(),
    /** Admin only — the candidate accepted in their place (a replacement). */
    replacedBy: historyMemberSchema.optional(),
  }),
  z.object({
    ...historyEventBase,
    kind: z.literal("removed"),
    /** Admin only. */
    reason: z.nativeEnum(RemovalReason).optional(),
    /** Admin only. */
    notes: z.string().optional(),
    /** Admin only — the incoming member of an accepted replacement request. */
    replacedBy: historyMemberSchema.optional(),
  }),
  /** A Leader reported that the member resigned or should be removed. */
  z.object({
    ...historyEventBase,
    kind: z.literal("exit_reported"),
    exitKind: z.nativeEnum(ExitReportKind),
    /** Admin only. */
    reason: z.nativeEnum(RemovalReason).optional(),
    /** Admin only. */
    notes: z.string().optional(),
  }),
  /** An Admin rejected a pending Exit Report; the member stays. */
  z.object({
    ...historyEventBase,
    kind: z.literal("exit_report_rejected"),
    exitKind: z.nativeEnum(ExitReportKind).optional(),
    /** Admin only. */
    rejectionNote: z.string().optional(),
  }),
  /** Admin only — the whole event is omitted for non-Admins. */
  z.object({
    ...historyEventBase,
    kind: z.literal("petition_outcome"),
    outcome: z.enum(["won", "lost", "tie"]),
    seatNumber: z.number().int().nullable(),
    primaryDate: calendarDateSchema.nullable(),
    voteCount: z.number().int().nullable(),
    /** Set when a discrepancy undo restored this outcome; not a fresh result. */
    reversed: z.literal(true).optional(),
    /** Set when an Admin fixed this result's votes or date, or reopened it. */
    change: z.enum(["corrected", "reopened"]).optional(),
  }),
]);

export type HistoryEvent = z.infer<typeof historyEventSchema>;

export const committeeDetailResponseSchema = z.object({
  /** Identity: `committeeListId` for URLs/actions plus the composite key for adapters (plan §3.11). */
  committee: z.object({
    committeeListId: z.number().int(),
    cityTown: z.string(),
    legDistrict: z.number().int(),
    electionDistrict: z.number().int(),
    termId: z.string(),
    /** SRS §8.1 — Decimal serialized; null until known. */
    ltedWeight: z.string().nullable(),
    /** From the LTED crosswalk, trimmed; null when the committee's ED has no crosswalk entry. */
    assemblyDistrict: z.string().nullable(),
  }),
  term: z.object({
    id: z.string(),
    label: z.string(),
    startDate: calendarDateSchema,
    endDate: calendarDateSchema,
  }),
  maxSeatsPerLted: z.number().int(),
  /** Governance config: whether residency (the committee's AD) is checked at all. */
  requireAssemblyDistrictMatch: z.boolean(),
  /** Same rollup the grid shows for this committee (ticket 05's builder). */
  rollup: edRollupSchema,
  /** One row per seat plus unassigned rows; `contact` present iff Admin. */
  rows: z.array(seatRosterRowSchema),
  designationWeightSummary: designationWeightSummarySchema,
  /** SUBMITTED memberships in the active term, oldest first. */
  pending: z.array(pendingMembershipSchema),
  /** ACTIVE memberships with a pending Exit Report, oldest report first. */
  pendingExitReports: z.array(pendingExitReportSchema),
  /** Admin only — omitted for Leaders. */
  petitionContext: z.array(petitionOutcomeContextSchema).optional(),
  history: z.object({
    /** Newest first, capped at COMMITTEE_DETAIL_HISTORY_LIMIT. */
    events: z.array(historyEventSchema),
    hasMore: z.boolean(),
  }),
});

export type CommitteeDetailResponse = z.infer<
  typeof committeeDetailResponseSchema
>;

// ---------------------------------------------------------------------------
// Committee member name search (GET /api/committee/memberSearch)
// Leader and up; scope is decided on the server from the real session role.
// ---------------------------------------------------------------------------

/** Shortest query the endpoint runs; shorter ones are rejected with 400. */
export const MEMBER_SEARCH_MIN_LENGTH = 2;
/** Longest query accepted, so a pasted paragraph is not turned into a query. */
export const MEMBER_SEARCH_MAX_LENGTH = 60;
/** Most hits returned; `truncated` says when there were more. */
export const MEMBER_SEARCH_LIMIT = 25;

/**
 * Splits a name query into words; each word must match a part of the name (see
 * `memberNameWhere`). "jane doe", "doe jane" and "doe, jane" all find Jane Doe.
 * Only the first four words count, which bounds the size of the database filter.
 */
export function memberSearchTerms(q: string): string[] {
  return q
    .split(/[\s,]+/)
    .filter((t) => t !== "")
    .slice(0, 4);
}

/**
 * True when `q` holds enough to search: at least `MEMBER_SEARCH_MIN_LENGTH`
 * letters once split into words. Punctuation and SQL `LIKE` wildcards
 * (`%`, `_`) do not count, so `,,` and `%%` never run a search that matches
 * everyone. Shared by the endpoint and the client.
 */
export function isSearchableMemberQuery(q: string): boolean {
  const letters = memberSearchTerms(q).join("").match(/\p{L}/gu);
  return (letters?.length ?? 0) >= MEMBER_SEARCH_MIN_LENGTH;
}

/** Parses `q` into its search words (see `memberSearchTerms`). */
export const memberSearchQuerySchema = z.object({
  q: z
    .string({ error: "q is required" })
    .max(MEMBER_SEARCH_MAX_LENGTH, {
      message: `q must be at most ${String(MEMBER_SEARCH_MAX_LENGTH)} characters`,
    })
    .refine(isSearchableMemberQuery, {
      message: `q must have at least ${String(MEMBER_SEARCH_MIN_LENGTH)} letters of a name`,
    })
    .transform(memberSearchTerms),
});

/** `active` is ACTIVE; `pending` is SUBMITTED or CONFIRMED. */
export const memberSearchStatusSchema = z.enum(["active", "pending"]);

export const memberSearchHitSchema = z.object({
  membershipId: z.string(),
  committeeListId: z.number().int(),
  firstName: z.string().nullable(),
  middleInitial: z.string().nullable(),
  lastName: z.string().nullable(),
  suffixName: z.string().nullable(),
  status: memberSearchStatusSchema,
  cityTown: z.string(),
  legDistrict: z.number().int(),
  electionDistrict: z.number().int(),
});

export type MemberSearchHit = z.infer<typeof memberSearchHitSchema>;

export const memberSearchResponseSchema = z.object({
  hits: z.array(memberSearchHitSchema),
  /** True when more than `MEMBER_SEARCH_LIMIT` members matched. */
  truncated: z.boolean(),
});

export type MemberSearchResponse = z.infer<typeof memberSearchResponseSchema>;
