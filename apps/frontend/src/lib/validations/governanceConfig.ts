import { IneligibilityReason } from "@prisma/client";
import { z } from "zod";
import { blankToNull } from "~/lib/blankToNull";

const DEFAULT_MIN_MAX_SEATS = 1;
const DEFAULT_MAX_MAX_SEATS = 12;

function parseGuardrailBound(
  value: string | undefined,
  fallback: number,
): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return parsed;
}

const configuredMin = parseGuardrailBound(
  process.env.GOVERNANCE_CONFIG_MIN_MAX_SEATS_PER_LTED,
  DEFAULT_MIN_MAX_SEATS,
);
const configuredMax = parseGuardrailBound(
  process.env.GOVERNANCE_CONFIG_MAX_MAX_SEATS_PER_LTED,
  DEFAULT_MAX_MAX_SEATS,
);

const minMaxSeatsPerLted =
  configuredMin <= configuredMax ? configuredMin : DEFAULT_MIN_MAX_SEATS;
const maxMaxSeatsPerLted =
  configuredMin <= configuredMax ? configuredMax : DEFAULT_MAX_MAX_SEATS;

export const GOVERNANCE_MAX_SEATS_GUARDRAILS = {
  minMaxSeatsPerLted,
  maxMaxSeatsPerLted,
} as const;

export const EXIT_REPORT_INSTRUCTIONS_MAX = 4000;

export const governanceConfigUpdateSchema = z
  .object({
    requiredPartyCode: z.string().trim().min(1, "Choose a required party"),
    maxSeatsPerLted: z.coerce
      .number({ invalid_type_error: "Max seats must be a number" })
      .int("Max seats must be a whole number")
      .min(
        GOVERNANCE_MAX_SEATS_GUARDRAILS.minMaxSeatsPerLted,
        `Max seats must be at least ${String(GOVERNANCE_MAX_SEATS_GUARDRAILS.minMaxSeatsPerLted)}`,
      )
      .max(
        GOVERNANCE_MAX_SEATS_GUARDRAILS.maxMaxSeatsPerLted,
        `Max seats must be at most ${String(GOVERNANCE_MAX_SEATS_GUARDRAILS.maxMaxSeatsPerLted)}`,
      ),
    requireAssemblyDistrictMatch: z.boolean({
      invalid_type_error: "requireAssemblyDistrictMatch must be boolean",
    }),
    nonOverridableIneligibilityReasons: z
      .array(z.nativeEnum(IneligibilityReason), {
        invalid_type_error:
          "nonOverridableIneligibilityReasons must be an array",
      })
      .default([]),
    /**
     * Shown to a Leader before they file an Exit Report. Plain text; blank
     * saves as null. Omitted keeps the current text.
     */
    exitReportInstructions: z
      .string()
      .max(
        EXIT_REPORT_INSTRUCTIONS_MAX,
        `Exit report instructions must be at most ${String(EXIT_REPORT_INSTRUCTIONS_MAX)} characters`,
      )
      .nullable()
      .optional()
      .transform((value) =>
        value === undefined ? undefined : blankToNull(value),
      ),
  })
  .strict();

export type GovernanceConfigUpdateInput = z.infer<
  typeof governanceConfigUpdateSchema
>;
