import { z } from 'zod';
import { adminDateSchema, voterSearchDateSchema } from '../calendarDate';
import { generateDesignatedPetitionDataSchema } from './designatedPetition';
import { partialVoterRecordSchema } from './voterRecord';
import {
  NUMBER_FIELDS,
  COMPUTED_BOOLEAN_FIELDS,
  DATE_FIELDS,
  STRING_FIELDS,
} from '../constants';
import {
  CSV_UPLOAD_PREFIX,
  VOTER_FILE_UPLOAD_PREFIX,
  isUploadKey,
} from '../uploadKeys';
import { isImportYear } from '../voterImport';
import { importVersionWarningCodeSchema } from '../voterImportVersion';

// Discriminated union schemas for each field type
const numberFieldSchema = z.object({
  field: z.enum(NUMBER_FIELDS),
  values: z
    .array(z.number().nullable())
    .min(1, 'At least one value is required'),
});

const computedBooleanFieldSchema = z.object({
  field: z.enum(COMPUTED_BOOLEAN_FIELDS),
  // Only allow true | null; false should be treated as absence
  value: z.literal(true).nullable(),
});

const stringFieldSchema = z.object({
  field: z.enum(STRING_FIELDS),
  values: z
    .array(z.string().nullable())
    .min(1, 'At least one value is required'),
});

// Searches send a day as `YYYY-MM-DD`. A page loaded before that format sends a UTC datetime, whose
// UTC day counts. The datetime has no year limit: its "extend after" sends today plus 100 years.
const searchDateSchema = z.union([
  voterSearchDateSchema,
  z.string().datetime(),
]);

// Date field with values array
const dateValuesFieldSchema = z.object({
  field: z.enum(DATE_FIELDS),
  values: z
    .array(searchDateSchema.nullable())
    .min(1, 'At least one value is required'),
});

// Date field with range object
const dateRangeFieldSchema = z
  .object({
    field: z.enum(DATE_FIELDS),
    range: z.object({
      startDate: searchDateSchema.nullable(),
      endDate: searchDateSchema.nullable(),
    }),
  })
  .refine((data) => !('values' in data), {
    message: 'Date range fields cannot have values property',
  });

// Union of date field types
const dateFieldSchema = z.union([dateValuesFieldSchema, dateRangeFieldSchema]);

// Search query field schema using union with proper discrimination
// Order matters: more specific schemas first
export const searchQueryFieldSchema = z.union([
  dateRangeFieldSchema, // Most specific - has 'range' property
  dateValuesFieldSchema, // Has 'values' property
  computedBooleanFieldSchema, // Has 'value' property
  numberFieldSchema, // Has 'values' property
  stringFieldSchema, // Has 'values' property
]);

// Plain VoterRecord fields a Committee Roster may include, in output order.
export const COMMITTEE_ROSTER_INCLUDE_FIELDS = ['telephone', 'email'] as const;
export type CommitteeRosterIncludeField =
  (typeof COMMITTEE_ROSTER_INCLUDE_FIELDS)[number];

// Shared XLSX configuration schema
export const xlsxConfigSchema = z
  .object({
    // Whether to include compound name and address fields
    includeCompoundFields: z
      .object({
        name: z.boolean().optional().default(true),
        address: z.boolean().optional().default(true),
        // Off unless sent. No default: GenerateReportData is the output type,
        // and a default would make this key required on every payload.
        mailingAddress: z.boolean().optional(),
      })
      .optional()
      .default({ name: true, address: true }),
    // Column order (if not specified, uses default order)
    columnOrder: z.array(z.string()).optional(),
    // Custom column headers (if not specified, uses field names)
    columnHeaders: z.record(z.string(), z.string()).optional(),
  })
  .optional();

// Base API schema for common fields
export const baseApiSchema = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
});

// Shared scope fields used by multiple report types
const scopeFieldsBase = z.object({
  scope: z.enum(['jurisdiction', 'countywide']),
  cityTown: z.string().optional(),
  legDistrict: z.number().optional(),
});

const scopeFieldsRefinement = (
  data: z.infer<typeof scopeFieldsBase>,
  ctx: z.RefinementCtx,
) => {
  if (
    data.scope === 'jurisdiction' &&
    (data.cityTown == null || data.cityTown.trim() === '')
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'cityTown is required when scope is jurisdiction',
      path: ['cityTown'],
    });
  }
};

// Individual report type schemas
const designatedPetitionReportSchema = z.object({
  type: z.literal('designatedPetition'),
  ...baseApiSchema.shape,
  format: z.literal('pdf'),
  payload: generateDesignatedPetitionDataSchema,
});

// Committee selection criteria schema
const committeeSelectionSchema = z.object({
  // If provided, only include committees from these city/town combinations
  cityTownFilters: z.array(z.string()).optional(),
  // If provided, only include committees from these legislative districts
  legDistrictFilters: z.array(z.number()).optional(),
  // If provided, only include committees from these election districts
  electionDistrictFilters: z.array(z.number()).optional(),
  // If true, include all committees (default behavior)
  includeAll: z.boolean().optional().default(true),
});

const ldCommitteesReportSchema = z.object({
  type: z.literal('ldCommittees'),
  ...baseApiSchema.shape,
  format: z.enum(['pdf', 'xlsx']),
  // Optional field to specify which VoterRecord fields to include
  includeFields: z.array(z.string()).optional().default([]),
  // XLSX-specific configuration (only applies when format is 'xlsx')
  xlsxConfig: xlsxConfigSchema,
});

const committeeRosterReportSchema = z.object({
  type: z.literal('committeeRoster'),
  ...baseApiSchema.shape,
  name: z.string(),
  format: z.enum(['pdf', 'xlsx']),
  ...scopeFieldsBase.shape,
  // Curated: only these plain VoterRecord fields may be picked for the roster.
  // Name, Address, and Mailing Address come from xlsxConfig.includeCompoundFields.
  includeFields: z
    .array(z.enum(COMMITTEE_ROSTER_INCLUDE_FIELDS))
    .optional()
    .default([]),
  xlsxConfig: xlsxConfigSchema,
});

const signInSheetReportSchema = z.object({
  type: z.literal('signInSheet'),
  ...baseApiSchema.shape,
  name: z.string(),
  format: z.literal('pdf'),
  ...scopeFieldsBase.shape,
  meetingDate: adminDateSchema.optional(),
  meetingName: z
    .string()
    .trim()
    .max(100)
    .transform((value) => value || undefined)
    .optional(),
});

const designationWeightSummaryReportSchema = z.object({
  type: z.literal('designationWeightSummary'),
  ...baseApiSchema.shape,
  name: z.string(),
  format: z.enum(['pdf', 'xlsx']),
  ...scopeFieldsBase.shape,
});

const vacancyReportSchema = z.object({
  type: z.literal('vacancyReport'),
  ...baseApiSchema.shape,
  name: z.string(),
  format: z.enum(['pdf', 'xlsx']),
  ...scopeFieldsBase.shape,
  vacancyFilter: z.enum(['all', 'vacantOnly']).default('vacantOnly'),
});

const changesReportSchema = z.object({
  type: z.literal('changesReport'),
  ...baseApiSchema.shape,
  name: z.string(),
  format: z.enum(['pdf', 'xlsx']),
  ...scopeFieldsBase.shape,
  dateFrom: adminDateSchema,
  dateTo: adminDateSchema,
});

const petitionOutcomesReportSchema = z.object({
  type: z.literal('petitionOutcomesReport'),
  ...baseApiSchema.shape,
  name: z.string(),
  format: z.enum(['pdf', 'xlsx']),
  ...scopeFieldsBase.shape,
});

const voterListReportSchema = z.object({
  type: z.literal('voterList'),
  ...baseApiSchema.shape,
  format: z.literal('xlsx'),
  searchQuery: z.array(searchQueryFieldSchema),
  includeFields: z.array(z.string()).optional().default([]),
  xlsxConfig: xlsxConfigSchema,
});

const absenteeReportSchema = z.object({
  type: z.literal('absenteeReport'),
  format: z.literal('xlsx'),
  ...baseApiSchema.shape,
  csvFileKey: z
    .string()
    .refine((key) => isUploadKey(key, CSV_UPLOAD_PREFIX), 'Not an uploaded CSV file'),
});

const voterImportReportSchema = z.object({
  type: z.literal('voterImport'),
  format: z.literal('txt'),
  ...baseApiSchema.shape,
  fileKey: z
    .string()
    .refine(
      (key) => isUploadKey(key, VOTER_FILE_UPLOAD_PREFIX),
      'Not an uploaded voter file',
    ),
  fileName: z.string().min(1, 'File name is required'),
  year: z
    .number()
    .int()
    .refine((year) => isImportYear(year), 'Year must be last year, this year or next year'),
  recordEntryNumber: z
    .number()
    .int()
    .min(1, 'Record entry number must be at least 1'),
  // The version warnings the user confirmed (see checkImportVersion).
  confirmedWarnings: z.array(importVersionWarningCodeSchema).optional(),
});

// Generate Report Schema - discriminated union for different report types
const generateReportVariants = [
  designatedPetitionReportSchema,
  ldCommitteesReportSchema,
  committeeRosterReportSchema,
  voterListReportSchema,
  absenteeReportSchema,
  voterImportReportSchema,
  signInSheetReportSchema,
  designationWeightSummaryReportSchema,
  vacancyReportSchema,
  changesReportSchema,
  petitionOutcomesReportSchema,
] as const;

export const generateReportSchema = z
  .discriminatedUnion('type', generateReportVariants)
  .superRefine((data, ctx) => {
    if ('scope' in data) {
      scopeFieldsRefinement(
        {
          scope: data.scope,
          cityTown: 'cityTown' in data ? data.cityTown : undefined,
        },
        ctx,
      );
    }
  });

// Additional fields for enriched report data
const enrichedFieldsSchema = z.object({
  reportAuthor: z.string().min(1, 'Report author is required'),
  jobId: z.string().cuid('Job ID must be a valid CUID'),
});

// Enrich each variant with `.merge(enrichedFieldsSchema)` inline. Do NOT route
// this through a generic helper: a generic `<T extends ZodObject<...>>` wrapper
// widens the merged shape to `{ [x: string]: any }`, erasing the `type` literal,
// which degrades `z.infer<typeof enrichedReportDataSchema>` to `never` for
// consumers. Inline `.merge()` keeps the discriminant, so the inferred type is
// correct and can be exported directly. Keep this list in sync with
// `generateReportVariants` above.
const enrichedReportVariants = [
  designatedPetitionReportSchema.merge(enrichedFieldsSchema),
  ldCommitteesReportSchema.merge(enrichedFieldsSchema),
  committeeRosterReportSchema.merge(enrichedFieldsSchema),
  voterListReportSchema.merge(enrichedFieldsSchema),
  absenteeReportSchema.merge(enrichedFieldsSchema),
  voterImportReportSchema.merge(enrichedFieldsSchema),
  signInSheetReportSchema.merge(enrichedFieldsSchema),
  designationWeightSummaryReportSchema.merge(enrichedFieldsSchema),
  vacancyReportSchema.merge(enrichedFieldsSchema),
  changesReportSchema.merge(enrichedFieldsSchema).extend({
    // Worker-only, set by /api/generateReport from the requester's actual
    // privilege (never from the client body, which `generateReportSchema`
    // strips it from). Petition results are Admin-only
    // (leader-petition-visibility/01): unless this is `true`, the worker emits
    // no "Petition Won"/"Petition Lost" rows or vote counts.
    includePetitionOutcomes: z.boolean().optional(),
  }),
  petitionOutcomesReportSchema.merge(enrichedFieldsSchema),
] as const;

// What the report server's `/start-job` accepts. Jobs the worker queues for itself
// (`boeEligibilityFlagging`) stay out, so a request can't start one.
export const enrichedReportDataSchema = z
  .discriminatedUnion('type', enrichedReportVariants)
  .superRefine((data, ctx) => {
    if ('scope' in data) {
      scopeFieldsRefinement(
        {
          scope: data.scope,
          cityTown: 'cityTown' in data ? data.cityTown : undefined,
        },
        ctx,
      );
    }
  });

// Voter import metadata schema (reusable)
export const voterImportMetadataSchema = z.object({
  recordsProcessed: z.number(),
  recordsCreated: z.number(),
  recordsUpdated: z.number(),
  dropdownsUpdated: z.boolean(),
});

// Warnings about a report that completed but needs the user's attention
// (e.g. a designating petition sheet that runs onto a second page).
export const reportWarningsMetadataSchema = z.object({
  warnings: z.array(z.string()).min(1),
});

// Report complete webhook payload schema
export const reportCompleteWebhookPayloadSchema = z.object({
  success: z.boolean(),
  jobId: z.string().cuid('Job ID must be a valid CUID'),
  type: z.string().optional(),
  url: z.string().optional(),
  error: z.string().optional(),
  // Set when the worker declined the job. Shown to the user, unlike `error`.
  refusal: z.string().optional(),
  metadata: z
    .union([voterImportMetadataSchema, reportWarningsMetadataSchema])
    .optional(),
});

// API response schemas
export const generateReportResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  numJobs: z.number().int().min(0, 'Number of jobs must be non-negative'),
});

// Frontend transformed response schema
export const generateReportFrontendResponseSchema = z.object({
  reportId: z.string().cuid('Report ID must be a valid CUID'),
  jobsAhead: z.number().int().min(0, 'Jobs ahead must be non-negative'),
});

export const reportCompleteResponseSchema = z.object({
  received: z.boolean(),
  skipped: z.boolean().optional(),
});

// Error response schema
export const errorResponseSchema = z.object({
  error: z.string(),
  message: z.unknown().optional(),
  details: z.array(z.any()).optional(),
  issues: z.array(z.any()).optional(),
});

// Utility type to extract field names from SearchQueryField
export type SearchableFieldName = SearchQueryField['field'];

// Utility type to get the value type for a specific field
export type FieldValueType<T extends SearchableFieldName> =
  T extends (typeof NUMBER_FIELDS)[number]
    ? number | null
    : T extends (typeof COMPUTED_BOOLEAN_FIELDS)[number]
      ? true | null
      : T extends (typeof DATE_FIELDS)[number]
        ? string | null | { startDate: string | null; endDate: string | null }
        : T extends (typeof STRING_FIELDS)[number]
          ? string | null
          : never;

// Type exports
export type GenerateReportData = z.infer<typeof generateReportSchema>;
/** A request as a form sends it, unchecked: dates are plain strings, and fields with a default may be missing. */
export type GenerateReportRequest = z.input<typeof generateReportSchema>;
export type EnrichedReportData = z.infer<typeof enrichedReportDataSchema>;

// Enforce, at compile time, that `enrichedReportVariants` stays in sync with
// `generateReportVariants`: every generate variant's `type` must have a matching
// enriched variant. Because the enriched list is hand-maintained (see the comment
// on `enrichedReportVariants`), dropping a variant would otherwise silently narrow
// `EnrichedReportData` with no error. If this line fails to compile, add the
// missing variant's `.merge(enrichedFieldsSchema)` to `enrichedReportVariants`.
type _EnrichedCoversGenerate = Exclude<
  GenerateReportData['type'],
  EnrichedReportData['type']
> extends never
  ? true
  : { error: 'A generateReport variant is missing from enrichedReportVariants' };
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _assertEnrichedExhaustive: _EnrichedCoversGenerate = true;
export type VoterImportMetadata = z.infer<typeof voterImportMetadataSchema>;
export type ReportWarningsMetadata = z.infer<
  typeof reportWarningsMetadataSchema
>;
export type ReportCompleteWebhookPayload = z.infer<
  typeof reportCompleteWebhookPayloadSchema
>;
export type GenerateReportResponse = z.infer<
  typeof generateReportResponseSchema
>;
export type GenerateReportFrontendResponse = z.infer<
  typeof generateReportFrontendResponseSchema
>;
export type ReportCompleteResponse = z.infer<
  typeof reportCompleteResponseSchema
>;
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
export type SearchQueryField = z.infer<typeof searchQueryFieldSchema>;
export type CommitteeSelection = z.infer<typeof committeeSelectionSchema>;

import {
  SCOPE_REPORT_TYPES,
  type ScopeReportType,
} from '../scopeReportRegistry';

export { SCOPE_REPORT_TYPES, type ScopeReportType };

// Extract the union variants that correspond to scope-based report types
export type ScopedReportData = Extract<
  GenerateReportData,
  { type: ScopeReportType }
>;

export type ScopedReportRequest = Extract<
  GenerateReportRequest,
  { type: ScopeReportType }
>;

// Compile-time exhaustiveness check: ensure every GenerateReportData variant
// with a `scope` field is listed in SCOPE_REPORT_TYPES.
// If a new scope-based schema is added to generateReportSchema but not to
// SCOPE_REPORT_TYPES, this line will produce a TS error.
type _ScopeExhaustive = Exclude<
  Extract<GenerateReportData, { scope: string }>['type'],
  ScopeReportType
> extends never
  ? true
  : { error: 'A scope-based report type is missing from SCOPE_REPORT_TYPES' };
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _assertExhaustive: _ScopeExhaustive = true;

/** Type guard that narrows GenerateReportData to the scope-based variants. */
export function isScopedReportData(
  data: GenerateReportData,
): data is ScopedReportData {
  return (SCOPE_REPORT_TYPES as readonly string[]).includes(data.type);
}
