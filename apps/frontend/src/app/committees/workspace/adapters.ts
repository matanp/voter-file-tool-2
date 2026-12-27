/**
 * Action adapters (plan §8, §9): the only place the action drawer's requests
 * meet endpoint URLs. Each translates a `CommitteeAction` into the body the
 * existing endpoint already accepts (`/api/committee/add`, `requestAdd`,
 * `remove`), keyed on the composite key the action's `CommitteeRef` carries.
 * Thin by design: no command-service changes (map "Out of scope").
 *
 * Which endpoint a candidate goes to follows the *acting* privilege (client
 * visibility only, skills/auth-check-patterns); every endpoint re-checks the
 * actual session privilege and decides eligibility itself.
 */
import {
  PrivilegeLevel,
  type ExitReportKind,
  type MembershipType,
  type RemovalReason,
  type ResignationMethod,
  type VoterRecord,
} from "@prisma/client";
import { z } from "zod";
import { actionName, errorCode, track } from "~/lib/analytics";
// The client-safe entry point: the package root also exports PrismaClient.
import { committeeResidencySearchFilter } from "@voter-file-tool/shared-prisma/committeeResidency";
import {
  adminDateSchema,
  normalizeSearchQuery,
  searchableFieldEnum,
  type SearchQueryField,
} from "@voter-file-tool/shared-validators";

import { errorMessage, firstFieldErrors, readJson } from "./apiJson";
import type { EligibilityWarning } from "~/lib/eligibility";
import {
  LETTER_MAX_BYTES,
  LETTER_SIZE_MESSAGE,
  LETTER_TYPE_MESSAGE,
  declaredLetterType,
  letterUploadGrantSchema,
  type StagedLetter,
} from "~/lib/resignationLetter";
import type { EligibilityPreflightResponse } from "~/lib/eligibilityPreflight";
import { hasPrivilegeFor } from "~/lib/utils";
import {
  exitInstructionsResponseSchema,
  type committeeDataSchema,
  type committeeRequestDataSchema,
  type PendingExitReport,
  type confirmExitReportSchema,
  type LetterUploadRequest,
  type rejectExitReportSchema,
  type removeCommitteeDataSchema,
  type replacementExitReportSchema,
  type reportExitDataSchema,
  type resignCommitteeDataSchema,
} from "~/lib/validations/committee";
import {
  hasLegDistrict,
  type CommitteeRef,
} from "~/lib/committees/committeeRef";
import type { CandidateCommitteeRef, CommitteeAction } from "./committeeAction";

/** The add-flow actions: both pick a candidate. */
export type CandidateAction = Extract<
  CommitteeAction,
  { kind: "add-member" | "replace-member" }
>;

/** `add`: Admin direct add. `submit`: a candidate submitted for review. */
export type CandidateSubmissionMode = "add" | "submit";

/**
 * How `action` is carried out at the acting privilege, or null when it is not
 * offered: ReadAccess gets nothing, and Admin is not offered replace (plan §8
 * "Replacement in v1").
 */
export function candidateSubmissionMode(
  action: CandidateAction,
  actingPrivilege: PrivilegeLevel,
): CandidateSubmissionMode | null {
  if (!hasPrivilegeFor(actingPrivilege, PrivilegeLevel.RequestAccess)) {
    return null;
  }
  const isAdmin = hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Admin);
  if (action.kind === "replace-member") return isAdmin ? null : "submit";
  return isAdmin ? "add" : "submit";
}

/**
 * The legislative district as the endpoints take it: towns without LDs carry
 * the sentinel (-1) in read models, and the endpoints want the key omitted.
 */
function legDistrictParam(committee: CommitteeRef): { legDistrict?: number } {
  return hasLegDistrict(committee) ? { legDistrict: committee.legDistrict } : {};
}

function trimmedOrOmit<K extends string>(
  key: K,
  value: string | undefined,
): Partial<Record<K, string>> {
  const trimmed = value?.trim();
  return trimmed ? ({ [key]: trimmed } as Record<K, string>) : {};
}

// --- Candidate search ----------------------------------------------------------

export type CandidateSearchInput = {
  voterId: string;
  firstName: string;
  lastName: string;
  /**
   * Restrict to voters who meet the residency rule: living in the committee's
   * assembly district (town, LD and ED don't matter). Adds nothing when
   * `requireAssemblyDistrictMatch` is off, as the server then checks no
   * residency. Not offered for a committee with no AD (`canFilterEligibleOnly`).
   */
  onlyEligible: boolean;
};

/**
 * False when the AD check is on but the committee's ED has no crosswalk entry:
 * there is no AD to filter by, and the server would stop every candidate. The
 * committee's ED is deliberately not used instead.
 */
export function canFilterEligibleOnly(
  committee: CandidateCommitteeRef,
  requireAssemblyDistrictMatch: boolean,
): boolean {
  return (
    committeeResidencySearchFilter(
      committee.assemblyDistrict,
      requireAssemblyDistrictMatch,
    ) !== null
  );
}

export function candidateSearchQuery(
  committee: CandidateCommitteeRef,
  input: CandidateSearchInput,
  requireAssemblyDistrictMatch: boolean,
): SearchQueryField[] {
  const query: SearchQueryField[] = [];
  if (input.onlyEligible) {
    query.push(
      ...(committeeResidencySearchFilter(
        committee.assemblyDistrict,
        requireAssemblyDistrictMatch,
      ) ?? []),
    );
  }
  const text: Array<[SearchQueryField["field"], string]> = [
    [searchableFieldEnum.enum.VRCNUM, input.voterId],
    [searchableFieldEnum.enum.firstName, input.firstName],
    [searchableFieldEnum.enum.lastName, input.lastName],
  ];
  for (const [field, value] of text) {
    const trimmed = value.trim();
    if (trimmed) query.push({ field, values: [trimmed] } as SearchQueryField);
  }
  return query;
}

/** The voter fields the drawer shows; everything else in the record is ignored. */
const candidateRecordSchema = z.object({
  VRCNUM: z.string(),
  firstName: z.string().nullable().default(null),
  middleInitial: z.string().nullable().default(null),
  lastName: z.string().nullable().default(null),
  suffixName: z.string().nullable().default(null),
  houseNum: z.number().nullable().default(null),
  halfAddress: z.string().nullable().default(null),
  street: z.string().nullable().default(null),
  apartment: z.string().nullable().default(null),
  city: z.string().nullish(),
  L_T: z.string().nullish(),
  electionDistrict: z.number().nullish(),
  party: z.string().nullish(),
});

export type CandidateRecord = z.infer<typeof candidateRecordSchema>;

const candidateSearchResponseSchema = z.object({
  data: z.array(candidateRecordSchema),
  totalRecords: z.number().optional(),
});

export type CandidateSearchResult = {
  candidates: CandidateRecord[];
  /** Matches across all pages (only the first page is returned). */
  total: number;
};

export const CANDIDATE_PAGE_SIZE = 10;

export async function searchCandidates(
  query: SearchQueryField[],
  signal?: AbortSignal,
): Promise<CandidateSearchResult> {
  const body = await postRecordSearch(
    query,
    CANDIDATE_PAGE_SIZE,
    "Unable to search voter records.",
    signal,
  );
  const parsed = candidateSearchResponseSchema.parse(body);
  return {
    candidates: parsed.data,
    total: parsed.totalRecords ?? parsed.data.length,
  };
}

// --- Voter details ---------------------------------------------------------------

const voterRecordResponseSchema = z.object({
  data: z.array(z.object({ VRCNUM: z.string() }).passthrough()),
});

/**
 * The member's full voter record, for the details view. Goes through record
 * search, so it shows a member exactly what record search would. Resolves to
 * null when the record is gone.
 */
export async function fetchVoterRecord(
  voterRecordId: string,
  signal?: AbortSignal,
): Promise<VoterRecord | null> {
  const body = await postRecordSearch(
    [{ field: searchableFieldEnum.enum.VRCNUM, values: [voterRecordId] }],
    1,
    "Unable to load voter record.",
    signal,
  );
  const record = voterRecordResponseSchema
    .parse(body)
    .data.find((r) => r.VRCNUM === voterRecordId);
  // Dates arrive as strings; `VoterCard` only formats them.
  return (record as VoterRecord | undefined) ?? null;
}

// --- Eligibility preflight -------------------------------------------------------

/**
 * Read-only preflight; the mutation endpoints stay authoritative.
 * `removeMemberId` is the voter the candidate would replace, or null.
 */
export async function fetchCandidateEligibility(
  committee: CommitteeRef,
  voterRecordId: string,
  removeMemberId: string | null,
  signal?: AbortSignal,
): Promise<EligibilityPreflightResponse> {
  const params = new URLSearchParams({
    voterRecordId,
    committeeListId: String(committee.committeeListId),
    ...(removeMemberId !== null ? { removeMemberId } : {}),
  });
  const response = await fetch(`/api/committee/eligibility?${params.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal,
  });
  const body = await readJson(response);
  if (!response.ok) {
    throw new Error(errorMessage(body, "Failed to check eligibility"));
  }
  return body as EligibilityPreflightResponse;
}

// --- Candidate submission ----------------------------------------------------------

export type CandidateDetails = {
  candidateId: string;
  /** Admin add only; `requestAdd` has no membership type. */
  membershipType?: MembershipType;
  /** Admin add only: the meeting that appointed the member (Appointed only). */
  meetingRecordId?: string;
  email?: string;
  phone?: string;
  /** Submissions only: notes for the reviewer. */
  notes?: string;
  /** Admin add only: sent with `forceAdd` when non-blank. */
  overrideReason?: string;
  /** Replace only: the outgoing member's exit (ticket 09). */
  replacementExit?: ReplacementExit;
};

/**
 * A replacement's outgoing half (ticket 09): file a report for the member
 * being replaced, or pair with the one already pending for them (the Leader
 * saw it at `reportedAt`), as it is or with its fields rewritten.
 */
export type ReplacementExit =
  | { kind: "new"; input: ExitReportInput }
  | { kind: "keep"; reportedAt: string }
  | { kind: "update"; reportedAt: string; input: ExitReportInput };

export type ActionOutcome =
  /** `message` is the success toast's description. */
  | { ok: true; message: string }
  /** The server's hard stops (`INELIGIBLE`). */
  | { ok: false; kind: "ineligible"; reasons: string[] }
  /**
   * `letterRejected`: the server refused the staged Resignation Letter and deleted it.
   * `fieldErrors`: a 422's per-field messages (first one per field), keyed by body field.
   */
  | {
      ok: false;
      kind: "error";
      message: string;
      letterRejected?: true;
      fieldErrors?: Partial<Record<string, string>>;
    };

type AddBody = z.input<typeof committeeDataSchema>;
type RequestAddBody = z.input<typeof committeeRequestDataSchema>;
/** A body field of `add` or `requestAdd`: the keys a submission's `fieldErrors` use. */
export type SubmissionBodyField = keyof AddBody | keyof RequestAddBody;

function addBody(committee: CommitteeRef, details: CandidateDetails): AddBody {
  const overrideReason = details.overrideReason?.trim();
  return {
    cityTown: committee.cityTown,
    ...legDistrictParam(committee),
    electionDistrict: committee.electionDistrict,
    memberId: details.candidateId,
    ...(details.membershipType ? { membershipType: details.membershipType } : {}),
    ...(details.meetingRecordId ? { meetingRecordId: details.meetingRecordId } : {}),
    ...(overrideReason ? { forceAdd: true, overrideReason } : {}),
    ...trimmedOrOmit("email", details.email),
    ...trimmedOrOmit("phone", details.phone),
  };
}

function requestAddBody(
  action: CandidateAction,
  details: CandidateDetails,
): RequestAddBody {
  return {
    cityTown: action.committee.cityTown,
    ...legDistrictParam(action.committee),
    electionDistrict: action.committee.electionDistrict,
    addMemberId: details.candidateId,
    ...(action.kind === "replace-member"
      ? {
          removeMemberId: action.memberId,
          ...replacementExitBody(details.replacementExit),
        }
      : {}),
    ...trimmedOrOmit("requestNotes", details.notes),
    ...trimmedOrOmit("email", details.email),
    ...trimmedOrOmit("phone", details.phone),
  };
}

type SuccessBody = {
  success?: boolean;
  idempotent?: boolean;
  warnings?: EligibilityWarning[];
};

export async function submitCandidate(
  action: CandidateAction,
  mode: CandidateSubmissionMode,
  details: CandidateDetails,
): Promise<ActionOutcome> {
  const [url, body] =
    mode === "add"
      ? ["/api/committee/add", addBody(action.committee, details)]
      : ["/api/committee/requestAdd", requestAddBody(action, details)];

  const result = await postJson(url, body);
  if (!result.ok) return result;
  const response = (result.body ?? {}) as SuccessBody;
  // Server warnings are nonblocking: both endpoints return them on success,
  // and the toast carries them (the drawer closes).
  const withWarnings = (base: string) => {
    const text = (response.warnings ?? []).map((w) => w.message).join(" ");
    return text ? `${base}. ${text}` : base;
  };

  if (mode === "add") {
    return {
      ok: true,
      // An idempotent add writes nothing, so a meeting sent with it is not recorded.
      message: response.idempotent
        ? details.meetingRecordId
          ? "Member already connected to committee. They were already active, so the meeting was not recorded"
          : "Member already connected to committee"
        : withWarnings("Committee member added successfully"),
    };
  }
  if (action.kind === "replace-member") {
    return {
      ok: true,
      message: withWarnings(
        "Submitted the replacement for approval. The member being replaced stays on the committee until an Admin accepts it",
      ),
    };
  }
  return { ok: true, message: withWarnings("Submitted your request for approval") };
}

/** The exit fields a replacement sends: a new report, a rewrite, or the pending report as it is. */
function replacementExitBody(
  exit: ReplacementExit | undefined,
): Pick<RequestAddBody, "exitReport" | "existingExitReportedAt"> {
  if (!exit) return {};
  return {
    ...(exit.kind !== "new" ? { existingExitReportedAt: exit.reportedAt } : {}),
    ...(exit.kind !== "keep" ? exitReportFieldsBody(exit.input) : {}),
  };
}

/**
 * The `exitReport` a replacement sends, or nothing while the form is
 * incomplete (the server then refuses the replacement).
 */
function exitReportFieldsBody(
  input: ExitReportInput,
): Pick<RequestAddBody, "exitReport"> {
  const fields = exitReportFields(input);
  return fields ? { exitReport: fields } : {};
}

// --- Removal and resignation (ticket 14) ---------------------------------------------

export type RemovalAction = Extract<CommitteeAction, { kind: "remove-member" }>;
export type ResignationAction = Extract<CommitteeAction, { kind: "record-resignation" }>;

/** Form state; `""` is "not chosen yet". */
export type RemovalInput = { reason: RemovalReason | ""; notes: string };
/** A resignation has no reason (SRS §5, §6.5); notes can say why. */
export type ResignationInput = {
  dateReceived: string;
  method: ResignationMethod | "";
  notes: string;
};

const OTHER_NEEDS_NOTES = "Notes are required when the reason is Other.";

/**
 * What still blocks a removal (SRS 2.5): a reason, and notes for **Other**.
 * Mirrors `removeCommitteeDataSchema`, which the endpoint enforces anyway.
 */
export function removalProblems(input: RemovalInput): string[] {
  if (input.reason === "") return ["Choose a reason."];
  if (input.reason === "OTHER" && input.notes.trim() === "") return [OTHER_NEEDS_NOTES];
  return [];
}

/**
 * What still blocks recording a resignation (SRS 2.3 / §6.5): the received
 * date and the method (`resignCommitteeDataSchema`).
 */
export function resignationProblems(
  input: Pick<ResignationInput, "dateReceived" | "method">,
): string[] {
  const problems: string[] = [];
  const dateReceived = input.dateReceived.trim();
  if (dateReceived === "") {
    problems.push("Enter the date the resignation was received.");
  } else {
    const issue = adminDateSchema.safeParse(dateReceived).error?.issues[0];
    if (issue) problems.push(`Date received: ${issue.message}.`);
  }
  if (input.method === "") problems.push("Choose how it was received.");
  return problems;
}

type RemoveBody = z.input<typeof removeCommitteeDataSchema>;
type ResignBody = z.input<typeof resignCommitteeDataSchema>;

function memberKey(action: Pick<CommitteeAction & { memberId: string }, "committee" | "memberId">) {
  return {
    cityTown: action.committee.cityTown,
    ...legDistrictParam(action.committee),
    electionDistrict: action.committee.electionDistrict,
    memberId: action.memberId,
  };
}

/** Administrative removal (Admin-only endpoint). Call once `removalProblems` is empty. */
export async function submitRemoval(
  action: Pick<RemovalAction, "committee" | "memberId">,
  input: RemovalInput,
): Promise<ActionOutcome> {
  if (input.reason === "") return { ok: false, kind: "error", message: "Choose a reason." };
  const body: RemoveBody = {
    ...memberKey(action),
    removalReason: input.reason,
    ...trimmedOrOmit("removalNotes", input.notes),
  };
  const result = await postJson("/api/committee/remove", body);
  return result.ok ? { ok: true, message: "Committee member removed successfully" } : result;
}

/** Records a resignation (`action: "RESIGN"` on the remove endpoint). */
export async function submitResignation(
  action: Pick<ResignationAction, "committee" | "memberId">,
  input: ResignationInput,
  /** The Admin's own upload; without one, a pending report's letter is kept. */
  letter: StagedLetter | null = null,
): Promise<ActionOutcome> {
  if (input.method === "") {
    return { ok: false, kind: "error", message: resignationProblems(input).join(" ") };
  }
  const body: ResignBody = {
    ...memberKey(action),
    action: "RESIGN",
    resignationDateReceived: input.dateReceived.trim(),
    resignationMethod: input.method,
    ...trimmedOrOmit("removalNotes", input.notes),
    ...(letter ? { letter } : {}),
  };
  const result = await postJson("/api/committee/remove", body);
  return result.ok ? { ok: true, message: "Resignation recorded successfully" } : result;
}

// --- Exit Reports (leader-feedback-2026-11 ticket 01) ---------------------------------

export type ExitReportAction = Extract<CommitteeAction, { kind: "report-exit" }>;

/**
 * A Leader's Exit Report form. The Admin confirms it as reported, so a
 * resignation needs the date received and method, and a removal needs a
 * reason (notes for Other). Fields for the other kind are kept while the
 * Leader switches but never sent.
 */
export type ExitReportInput = {
  kind: ExitReportKind | "";
  reason: RemovalReason | "";
  notes: string;
  dateReceived: string;
  method: ResignationMethod | "";
};

/** What still blocks an Exit Report (`reportExitDataSchema`), by kind. */
export function exitReportProblems(input: ExitReportInput): string[] {
  switch (input.kind) {
    case "":
      return ["Choose resignation or removal."];
    case "RESIGNATION":
      return resignationProblems(input);
    case "REMOVAL":
      return removalProblems(input);
  }
}

type ReportExitBody = z.input<typeof reportExitDataSchema>;
type ExitReportFieldsBody = z.input<typeof replacementExitReportSchema>;

/**
 * The report's fields as the endpoints take them, or null while
 * `exitReportProblems` isn't empty. Only the chosen kind's fields; the schema
 * refuses the other kind's.
 */
function exitReportFields(input: ExitReportInput): ExitReportFieldsBody | null {
  const { kind, reason, method } = input;
  if (exitReportProblems(input).length > 0 || kind === "") return null;
  const byKind: Partial<ExitReportFieldsBody> =
    kind === "RESIGNATION"
      ? {
          resignationDateReceived: input.dateReceived.trim(),
          ...(method !== "" ? { resignationMethod: method } : {}),
        }
      : reason !== ""
        ? { removalReason: reason }
        : {};
  return { kind, ...byKind, ...trimmedOrOmit("removalNotes", input.notes) };
}

/** Files the report (RequestAccess+). Call once `exitReportProblems` is empty. */
export async function submitExitReport(
  action: ExitReportAction,
  input: ExitReportInput,
  /** A resignation's uploaded letter; ignored for a removal. */
  letter: StagedLetter | null = null,
): Promise<ActionOutcome> {
  const fields = exitReportFields(input);
  if (!fields) {
    return { ok: false, kind: "error", message: exitReportProblems(input).join(" ") };
  }
  const body: ReportExitBody = {
    ...memberKey(action),
    ...fields,
    ...(letter && fields.kind === "RESIGNATION" ? { letter } : {}),
  };
  const result = await postJson("/api/committee/exitReport", body);
  return result.ok
    ? {
        ok: true,
        message: "Reported for Admin review. The member stays on the committee until an Admin confirms it.",
      }
    : result;
}

/** Admin confirms the pending report it was shown, exactly as reported. */
export async function confirmExitReport(
  report: Pick<PendingExitReport, "membershipId" | "reportedAt" | "kind">,
  note: string,
): Promise<ActionOutcome> {
  const body: z.input<typeof confirmExitReportSchema> = {
    membershipId: report.membershipId,
    exitReportedAt: report.reportedAt,
    ...trimmedOrOmit("note", note),
  };
  const result = await postJson("/api/committee/exitReport/confirm", body);
  if (!result.ok) return result;
  return {
    ok: true,
    message: report.kind === "RESIGNATION" ? "Resignation confirmed" : "Removal confirmed",
  };
}

/** Admin rejects the pending report it was shown. */
export async function rejectExitReport(
  report: Pick<PendingExitReport, "membershipId" | "reportedAt">,
  note: string,
): Promise<ActionOutcome> {
  const body: z.input<typeof rejectExitReportSchema> = {
    membershipId: report.membershipId,
    exitReportedAt: report.reportedAt,
    ...trimmedOrOmit("note", note),
  };
  const result = await postJson("/api/committee/exitReport/reject", body);
  return result.ok ? { ok: true, message: "Exit report rejected" } : result;
}

/** The Admin-set instructions shown before a Leader files a report; null when none. */
export async function fetchExitInstructions(signal?: AbortSignal): Promise<string | null> {
  const response = await fetch("/api/committee/exit-instructions", {
    method: "GET",
    headers: { Accept: "application/json" },
    signal,
  });
  const body = await readJson(response);
  if (!response.ok) throw new Error(errorMessage(body, "Could not load the instructions"));
  return exitInstructionsResponseSchema.parse(body).text;
}

/**
 * The last instructions loaded this session, so the dialog can show them at
 * once while it refreshes. Only successful loads are kept: a failed request
 * leaves the previous text (or nothing) and the next load tries again.
 */
let cachedInstructions: { text: string | null } | null = null;
let instructionsInFlight: Promise<string | null> | null = null;
/** Bumped by a reset so a load sent before it can't write into the cache. */
let instructionsGeneration = 0;

/** The cached instructions, or undefined when none have loaded yet. */
export function cachedExitInstructions(): string | null | undefined {
  return cachedInstructions ? cachedInstructions.text : undefined;
}

/**
 * Loads the current instructions into the cache. A call made while a load is
 * in flight joins it rather than sending a second request.
 */
export function loadExitInstructions(): Promise<string | null> {
  if (instructionsInFlight) return instructionsInFlight;
  const generation = instructionsGeneration;
  const load = fetchExitInstructions()
    .then((text) => {
      if (generation === instructionsGeneration) cachedInstructions = { text };
      return text;
    })
    .finally(() => {
      if (instructionsInFlight === load) instructionsInFlight = null;
    });
  instructionsInFlight = load;
  return load;
}

/** Starts loading the instructions ahead of the dialog; errors surface there. */
export function prefetchExitInstructions(): void {
  loadExitInstructions().catch(() => undefined);
}

/** Test seam: forget the cached instructions. */
export function resetExitInstructionsCache(): void {
  instructionsGeneration += 1;
  cachedInstructions = null;
  instructionsInFlight = null;
}

// --- Plumbing ----------------------------------------------------------------------

/** POSTs a record search; throws the API's error (or `fallback`) on failure. */
async function postRecordSearch(
  query: SearchQueryField[],
  pageSize: number,
  fallback: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await fetch("/api/fetchFilteredData", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ searchQuery: normalizeSearchQuery(query), page: 1, pageSize }),
    signal,
  });
  const body = await readJson(response);
  if (!response.ok) throw new Error(errorMessage(body, fallback));
  return body;
}

/**
 * POSTs `body` and normalizes a failed reply (`{ error, ...extra }` with a
 * non-2xx status): `INELIGIBLE` with `reasons` (add, requestAdd) becomes an
 * ineligible outcome, anything else an error with the reply's message.
 */
async function postJson(
  url: string,
  body: unknown,
): Promise<{ ok: true; body: unknown } | Extract<ActionOutcome, { ok: false }>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    track("action_failed", { action: actionName(url), error_code: "network_error", http_status: null });
    return {
      ok: false,
      kind: "error",
      message: err instanceof Error ? err.message : "Request failed",
    };
  }
  const json = await readJson(response);
  const failure = json as {
    error?: unknown;
    reasons?: unknown;
    letterRejected?: unknown;
    fieldErrors?: unknown;
  } | null;

  if (failure?.error === "INELIGIBLE") {
    const reasons = Array.isArray(failure.reasons)
      ? failure.reasons.filter((r): r is string => typeof r === "string")
      : [];
    track("action_failed", {
      action: actionName(url),
      error_code: "INELIGIBLE",
      http_status: response.status,
      reasons,
    });
    return { ok: false, kind: "ineligible", reasons };
  }
  if (!response.ok) {
    track("action_failed", {
      action: actionName(url),
      error_code: errorCode(failure?.error, response.status),
      http_status: response.status,
    });
    // A validation 422 (`readJson`) names its fields; keep the first message of each.
    const fieldErrors = firstFieldErrors(json);
    return {
      ok: false,
      kind: "error",
      message: errorMessage(json, `Request failed with status ${response.status}`),
      ...(failure?.letterRejected === true ? { letterRejected: true as const } : {}),
      ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
    };
  }
  return { ok: true, body: json };
}

// --- Resignation Letters (leader-feedback-2026-11 ticket 08) --------------------------

/** Client-side size check before asking for an upload URL; the server re-checks the bytes. */
function letterSizeProblem(size: number): string | null {
  if (size === 0) return "The file is empty.";
  if (size > LETTER_MAX_BYTES) return LETTER_SIZE_MESSAGE;
  return null;
}

function putWithProgress(
  url: string,
  file: Blob,
  contentType: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    // Remove or Replace may have run while the upload URL was being fetched.
    if (signal?.aborted) {
      reject(new DOMException("Upload cancelled", "AbortError"));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    // Signed: must match the declared type exactly. Content-Length is set by the browser.
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error("The upload failed. Try again."));
    xhr.onerror = () => reject(new Error("The upload failed. Check your connection and try again."));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(file);
  });
}

/**
 * Gets a presigned URL and PUTs the file to staging. Resolves with what the
 * submit sends back; the server checks the file's real size and type then.
 */
export async function uploadResignationLetter(
  target: { committee: CommitteeRef; memberId: string },
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<{ ok: true; staged: StagedLetter } | { ok: false; message: string }> {
  const contentType = declaredLetterType(file);
  if (!contentType) return { ok: false, message: LETTER_TYPE_MESSAGE };
  const sizeProblem = letterSizeProblem(file.size);
  if (sizeProblem !== null) return { ok: false, message: sizeProblem };

  const body: LetterUploadRequest = {
    cityTown: target.committee.cityTown,
    ...legDistrictParam(target.committee),
    electionDistrict: target.committee.electionDistrict,
    memberId: target.memberId,
    contentType,
    size: file.size,
  };
  const result = await postJson("/api/committee/resignation-letter/upload-url", body);
  if (!result.ok) {
    return { ok: false, message: result.kind === "error" ? result.message : "Upload refused" };
  }
  const grant = letterUploadGrantSchema.safeParse(result.body);
  if (!grant.success) return { ok: false, message: "Unexpected response from the server" };
  try {
    await putWithProgress(grant.data.uploadUrl, file, grant.data.contentType, onProgress, signal);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "The upload failed" };
  }
  return {
    ok: true,
    staged: { stagingKey: grant.data.stagingKey, fileName: file.name },
  };
}
