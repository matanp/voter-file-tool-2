import { EligibilityFlagReason, EligibilityFlagStatus } from "@prisma/client";
import { z } from "zod";

const optionalNonEmptyString = z
  .string()
  .trim()
  .optional()
  .transform((value) => {
    if (value == null || value === "") return undefined;
    return value;
  });

/** A query-string integer; missing or empty means "not given". */
const optionalInteger = (schema: z.ZodNumber) =>
  z.preprocess(
    (value) => (value == null || value === "" ? undefined : Number(value)),
    schema.optional(),
  );

/** Rows the flag list loads at first, and adds with each "Load more". */
export const FLAG_LIST_PAGE_SIZE = 100;
/** Most rows one request returns. Counts always cover every match. */
export const FLAG_LIST_MAX_LIMIT = 2000;
export const FLAG_SEARCH_MAX_LENGTH = 60;

export const runEligibilityFlaggingSchema = z
  .object({
    termId: optionalNonEmptyString,
  })
  .strict();

export const eligibilityFlagsQuerySchema = z
  .object({
    status: z.nativeEnum(EligibilityFlagStatus).optional(),
    reason: z.nativeEnum(EligibilityFlagReason).optional(),
    termId: optionalNonEmptyString,
    committeeListId: optionalInteger(z.number().int().positive()),
    town: optionalNonEmptyString,
    legDistrict: optionalInteger(z.number().int()),
    /** Words of a member's name, or a voter ID. */
    q: z.string().trim().max(FLAG_SEARCH_MAX_LENGTH).optional(),
    /**
     * Flags raised only because the committee has no assembly district (no
     * crosswalk row) share one cause, so they are listed on their own.
     */
    missingCommitteeDistrict: z.enum(["only", "exclude"]).optional(),
    limit: optionalInteger(z.number().int().min(1).max(FLAG_LIST_MAX_LIMIT)),
  })
  .strict();

export const reviewEligibilityFlagSchema = z
  .object({
    decision: z.enum(["confirm", "dismiss"]),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

export type RunEligibilityFlaggingData = z.infer<
  typeof runEligibilityFlaggingSchema
>;
export type EligibilityFlagsQuery = z.infer<typeof eligibilityFlagsQuerySchema>;
export type ReviewEligibilityFlagData = z.infer<
  typeof reviewEligibilityFlagSchema
>;
