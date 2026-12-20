import { NextRequest } from "next/server";
import type { RequestInit as NextRequestInit } from "next/dist/server/web/spec-extension/request";
import {
  type Prisma,
  PrivilegeLevel,
  type CommitteeList,
  type CommitteeMembership,
  type CommitteeTerm,
  type VoterRecord,
  type CommitteeRequest,
  type CommitteeGovernanceConfig,
  type EligibilityFlag,
  type MembershipStatus,
} from "@prisma/client";
import type { Session } from "next-auth";
import type { z } from "zod";
import { mockAuthSession, mockHasPrivilege, prismaMock } from "./mocks";
import {
  committeeDataSchema,
  type CommitteeData,
  removeCommitteeDataSchema,
  type RemoveCommitteeData,
} from "~/lib/validations/committee";

type CommitteeValidationTestCase = {
  field: keyof CommitteeData;
  value: string;
  expectedError: string;
};

// Mock response type
export type MockResponse<T = unknown> = Pick<Response, "status" | "json"> & {
  json: () => Promise<T>;
};

/** Creates a Response-like object for mocking fetch. Typed to satisfy Response usage. */
export function mockJsonResponse<T>(
  data: T,
  init: {
    status?: number;
    contentType?: string;
    statusText?: string;
    /** Override json() e.g. to simulate rejection. */
    json?: () => Promise<unknown>;
    /** Set body for 200 responses with non-JSON content-type (avoids 204/empty fallback). */
    body?: unknown;
  } = {},
): Pick<Response, "ok" | "status" | "statusText" | "headers" | "json"> & {
  json: () => Promise<unknown>;
  body: unknown;
} {
  const status = init.status ?? 200;
  const ok = status >= 200 && status < 300;
  return {
    ok,
    status,
    statusText:
      init.statusText ??
      (ok
        ? "OK"
        : status === 400
          ? "Bad Request"
          : status === 500
            ? "Internal Server Error"
            : status === 503
              ? "Service Unavailable"
              : "Error"),
    headers: new Headers({
      "content-type": init.contentType ?? "application/json",
    }),
    json: init.json ?? (() => Promise.resolve(data)),
    body: init.body ?? {},
  };
}

/** Creates a 204 No Content response. */
export function mock204Response(): Pick<
  Response,
  "ok" | "status" | "statusText" | "headers"
> & { body: null } {
  return {
    ok: true,
    status: 204,
    statusText: "No Content",
    headers: new Headers(),
    body: null,
  };
}

/** Parse response JSON with type assertion. Use for test assertions. */
export async function parseJsonResponse<T>(response: Response): Promise<T> {
  const raw = (await response.json()) as unknown;
  return raw as T;
}

/**
 * Reads a response body and checks it against the schema the endpoint promises, rather
 * than asserting it into shape. A cast cannot fail on contract drift; this fails the test
 * with the Zod issues the moment the body stops matching what the schema says.
 */
export async function parseJsonResponseWith<Output>(
  response: Pick<Response, "json">,
  schema: z.ZodType<Output, z.ZodTypeDef, unknown>,
): Promise<Output> {
  const raw = (await response.json()) as unknown;
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new Error(
      `Response body does not match the schema:\n${JSON.stringify(
        result.error.issues,
        null,
        2,
      )}\n\nReceived:\n${JSON.stringify(raw, null, 2)}`,
    );
  }
  return result.data;
}

/** Common error response body shape for typed assertions. */
export type ErrorResponseBody = { error: string };

// Mock data factories
export const createMockSession = (
  overrides: Partial<Session> = {},
): Session => {
  const { user: userOverrides, ...restOverrides } = overrides;
  return {
    user: {
      id: "test-user-id",
      email: "test@example.com",
      name: "Test User",
      privilegeLevel: PrivilegeLevel.Admin,
      ...userOverrides,
    },
    privilegeLevel: PrivilegeLevel.Admin,
    expires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    ...restOverrides,
  };
};

export const createMockCommitteeData = (
  overrides: Partial<CommitteeData> = {},
  validate = true,
): CommitteeData => {
  const data = {
    cityTown: "Test City",
    legDistrict: 1,
    electionDistrict: 1,
    memberId: "TEST123456",
    ...overrides,
  };

  // Only validate if requested (for valid test data)
  if (validate) {
    return committeeDataSchema.parse(data);
  }

  // Return unvalidated data for invalid test cases
  return data as CommitteeData;
};

/** SRS 2.5 — Valid remove-committee request body (removalReason required). */
export const createMockRemoveCommitteeData = (
  overrides: Partial<RemoveCommitteeData> = {},
  validate = true,
): RemoveCommitteeData => {
  const data: RemoveCommitteeData = {
    cityTown: "Test City",
    legDistrict: 1,
    electionDistrict: 1,
    memberId: "TEST123456",
    removalReason: "PARTY_CHANGE",
    ...overrides,
  };
  if (validate) {
    return removeCommitteeDataSchema.parse(data);
  }
  return data;
};

/** CommitteeList with included memberships (for findUnique with include) */
export type CommitteeListWithMembers = CommitteeList & {
  memberships: (CommitteeMembership & { voterRecord: VoterRecord })[];
};

// ---------------------------------------------------------------------------
// CommitteeMembership mock helpers (pre-migration: not yet in PrismaClient)
// ---------------------------------------------------------------------------

/** A CommitteeMembership row as Prisma returns it. */
export type MockMembership = CommitteeMembership;

export const createMockMembership = (
  overrides: Partial<MockMembership> = {},
): MockMembership => ({
  id: "membership-test-id-001",
  voterRecordId: "TEST123456",
  committeeListId: 1,
  termId: DEFAULT_ACTIVE_TERM_ID,
  status: "SUBMITTED",
  membershipType: null,
  seatNumber: null,
  submittedAt: new Date("2024-01-01"),
  confirmedAt: null,
  activatedAt: null,
  resignedAt: null,
  removedAt: null,
  rejectedAt: null,
  rejectionNote: null,
  submittedById: "test-user-id",
  submissionMetadata: null,
  meetingRecordId: null,
  resignationDateReceived: null,
  resignationMethod: null,
  removalReason: null,
  removalNotes: null,
  petitionVoteCount: null,
  petitionPrimaryDate: null,
  petitionSeatNumber: null,
  exitReportedAt: null,
  exitReportedById: null,
  exitReportedKind: null,
  resignationLetterKey: null,
  resignationLetterContentType: null,
  resignationLetterFileName: null,
  replacementMembershipId: null,
  ...overrides,
});

/**
 * Routes `committeeMembership.findUnique` by its where clause over `rows`: by
 * `id`, by `replacementMembershipId` (a replacement's outgoing half, ticket
 * 09), or by the voter/committee/term key.
 */
export function stubMembershipRows(
  mock: typeof prismaMock,
  rows: MockMembership[],
): void {
  mock.committeeMembership.findUnique.mockImplementation(
    (args: Prisma.CommitteeMembershipFindUniqueArgs) => {
      const {
        id,
        replacementMembershipId,
        voterRecordId_committeeListId_termId: key,
      } = args.where;
      const found = rows.find((r) =>
        id !== undefined
          ? r.id === id
          : replacementMembershipId !== undefined
            ? r.replacementMembershipId === replacementMembershipId
            : key !== undefined &&
              r.voterRecordId === key.voterRecordId &&
              r.committeeListId === key.committeeListId &&
              r.termId === key.termId,
      );
      return resolvesTo<MockMembership | null>(found ?? null);
    },
  );
}

/** Typed mock model accessor for committeeMembership (pre-migration cast helper). */
type MockMembershipModel = {
  findUnique: jest.Mock;
  findFirst: jest.Mock;
  findMany: jest.Mock;
  count: jest.Mock;
  create: jest.Mock;
  update: jest.Mock;
  updateMany: jest.Mock;
};

/**
 * Access prismaMock.committeeMembership with a pre-migration type cast.
 * After `prisma generate` runs post-migration, replace with direct access.
 */
export const getMembershipMock = (mock: unknown): MockMembershipModel =>
  (mock as { committeeMembership: MockMembershipModel }).committeeMembership;

/**
 * Answers the capacity count from the query itself: `total` ACTIVE members, one
 * fewer when the query excludes `outgoingId` (a replacement). Call order
 * doesn't matter, so a check that forgets the outgoing member sees a full
 * committee.
 */
export function stubActiveMemberCount(
  mock: typeof prismaMock,
  total: number,
  outgoingId: string | null = null,
): void {
  mock.committeeMembership.count.mockImplementation(
    (args?: Prisma.CommitteeMembershipCountArgs) => {
      const id = args?.where?.id;
      const excluded = typeof id === "object" && id !== null ? id.not : undefined;
      return resolvesTo<number>(
        outgoingId !== null && excluded === outgoingId ? total - 1 : total,
      );
    },
  );
}

/** Typed mock model accessor for auditLog (pre-migration cast helper). */
type MockAuditLogModel = {
  create: jest.Mock;
  findMany: jest.Mock;
  findUnique: jest.Mock;
  count: jest.Mock;
};

/**
 * Access prismaMock.auditLog with a pre-migration type cast.
 * After `prisma generate` runs post-migration, replace with direct access.
 */
export const getAuditLogMock = (mock: unknown): MockAuditLogModel =>
  (mock as { auditLog: MockAuditLogModel }).auditLog;

/**
 * The interpolated values, in order, of the BOE rescan's raw UPDATEs in
 * packages/shared-prisma/src/boeEligibilityFlagging.ts. Read them with
 * `namedRawQueryValues` from mocks.ts.
 */
export const REFRESH_PENDING_FLAGS_PARAMS = [
  "updatedAt",
  "ids",
  "details",
  "sourceReportIds",
] as const;
export const RESOLVE_STALE_FLAGS_PARAMS = [
  "reviewedById",
  "reviewedAt",
  "updatedAt",
  "ids",
  "details",
] as const;

/** Typed mock model accessor for eligibilityFlag. */
type MockEligibilityFlagModel = {
  findUnique: jest.Mock;
  findMany: jest.Mock;
  createMany: jest.Mock;
  update: jest.Mock;
  updateMany: jest.Mock;
};

export const getEligibilityFlagMock = (
  mock: unknown,
): MockEligibilityFlagModel =>
  (mock as { eligibilityFlag: MockEligibilityFlagModel }).eligibilityFlag;

/** Typed mock model accessor for committeeUploadDiscrepancy. */
type MockDiscrepancyModel = {
  findUnique: jest.Mock;
  findMany: jest.Mock;
  upsert: jest.Mock;
  update: jest.Mock;
  deleteMany: jest.Mock;
};

export const getDiscrepancyMock = (mock: unknown): MockDiscrepancyModel =>
  (mock as { committeeUploadDiscrepancy: MockDiscrepancyModel })
    .committeeUploadDiscrepancy;

/** Signs the current test in as an Admin whose privilege checks all pass. */
export const authenticateAsAdmin = (userId = "test-user-id"): void => {
  mockAuthSession(
    createMockSession({
      user: { id: userId, privilegeLevel: PrivilegeLevel.Admin },
    }),
  );
  mockHasPrivilege(true);
};

/** Wraps expect.objectContaining so the result is typed as unknown (avoids no-unsafe-assignment). */
export function objectContainingMatcher<T extends object>(obj: T): unknown {
  return expect.objectContaining(obj) as unknown;
}

/** Wraps expect.arrayContaining so the result is typed as unknown (avoids no-unsafe-assignment). */
function arrayContainingMatcher(items: unknown[]): unknown {
  return expect.arrayContaining(items) as unknown;
}

/** Jest "anything" matcher wrapped to return unknown (avoids no-unsafe-assignment). */
export function expectAnything(): unknown {
  return expect.anything();
}

/** Wraps expect.any(Date) to return unknown (avoids no-unsafe-assignment). */
export function expectAnyDate(): unknown {
  return expect.any(Date) as unknown;
}

/** Returns expect.any(Date) typed for use in Prisma update matchers (avoids call-site cast). */
export function expectAnyDateForUpdate(): Date {
  return expect.any(Date) as unknown as Date;
}

/** Wraps expect.objectContaining for Prisma JSON value fields (avoids no-unsafe-assignment on InputJsonValue). */
export function jsonContaining(
  obj: Record<string, unknown>,
): Prisma.InputJsonValue {
  return expect.objectContaining(obj) as unknown as Prisma.InputJsonValue;
}

/** Matches JSON (e.g. audit metadata) that carries none of the given keys. */
export function jsonLacking(...keys: string[]): Prisma.InputJsonValue {
  return expect.not.objectContaining(
    Object.fromEntries(keys.map((key) => [key, expect.anything()])),
  ) as unknown as Prisma.InputJsonValue;
}

/**
 * Extract arguments from the Nth call to a Jest mock function.
 * Throws if the mock was not called enough times — use after asserting toHaveBeenCalled.
 */
export function getMockCallArgs(mockFn: jest.Mock, callIndex = 0): unknown[] {
  const call = mockFn.mock.calls[callIndex] as unknown[] | undefined;
  if (!call) {
    throw new Error(
      `Expected mock to have been called at least ${String(callIndex + 1)} time(s), but was called ${String(mockFn.mock.calls.length)} time(s)`,
    );
  }
  return call;
}

/**
 * The first argument of a mock's Nth call, named as the shape the caller passes.
 * Prisma delegate mocks type their calls too loosely to read fields off, so this
 * is the one place that gap is cast: `firstCallArg<{ where: { VRCNUM: string } }>(mock)`.
 */
export function firstCallArg<Args>(mockFn: jest.Mock, callIndex = 0): Args {
  return getMockCallArgs(mockFn, callIndex)[0] as Args;
}

/**
 * Typed matcher for prisma.committeeMembership.update calls.
 * Uses Prisma-generated CommitteeMembershipUpdateInput (schema is source of truth).
 */
export function expectMembershipUpdate(
  data: Partial<Prisma.CommitteeMembershipUpdateInput> &
    Record<string, unknown>,
  where?: { id: string; status?: MembershipStatus },
): unknown {
  if (where) {
    return objectContainingMatcher({
      where,
      data: objectContainingMatcher(data),
    });
  }
  return objectContainingMatcher({
    data: objectContainingMatcher(data),
  });
}

/**
 * Typed matcher for prisma.committeeMembership.updateMany calls.
 * Accepts a where clause and partial data (uses objectContaining for both).
 */
export function expectMembershipUpdateMany(
  data: Record<string, unknown>,
  where: Record<string, unknown>,
): unknown {
  return objectContainingMatcher({
    where,
    data: objectContainingMatcher(data),
  });
}

/**
 * Matcher for `writeMembershipExit`'s conditional `update` (the only way a
 * membership becomes RESIGNED / REMOVED): the row must still be ACTIVE.
 * `where` pins extra filters, such as the `exitReportedAt` the writer saw.
 */
export function expectMembershipExitWrite(
  membershipId: string,
  data: Partial<Prisma.CommitteeMembershipUncheckedUpdateManyInput>,
  where: Record<string, unknown> = {},
): unknown {
  return objectContainingMatcher({
    where: objectContainingMatcher({
      id: membershipId,
      status: "ACTIVE",
      ...where,
    }),
    data: objectContainingMatcher(data),
  });
}

/**
 * Typed matcher for prisma.committeeMembership.create calls.
 * Accepts partial create input (voterRecordId, committeeListId, etc.).
 */
export function expectMembershipCreate(
  data: Partial<Prisma.CommitteeMembershipCreateInput> &
    Record<string, unknown>,
): unknown {
  return objectContainingMatcher({
    data: objectContainingMatcher(data),
  });
}

/**
 * Typed matcher for prisma.auditLog.create calls (SRS 1.5b).
 */
export function expectAuditLogCreate(
  data: Partial<Prisma.AuditLogCreateInput> & Record<string, unknown>,
): unknown {
  return objectContainingMatcher({
    data: objectContainingMatcher(data),
  });
}

/**
 * Typed matcher for prisma.seat.createMany calls.
 * Accepts array of partial SeatCreateManyInput items (checked via arrayContaining).
 */
export function expectSeatCreateMany(args: {
  data: Array<Partial<Prisma.SeatCreateManyInput>>;
}): unknown {
  const itemMatchers = args.data.map((item) => objectContainingMatcher(item));
  return objectContainingMatcher({
    data: arrayContainingMatcher(itemMatchers),
  });
}

/**
 * Typed matcher for prisma.seat.updateMany calls.
 * data accepts Partial<SeatUpdateManyMutationInput> or matchers (e.g. expectAnything()).
 */
export function expectSeatUpdateMany(args: {
  where: { committeeListId: number };
  data: Record<string, unknown>;
}): unknown {
  return objectContainingMatcher({
    where: args.where,
    data: objectContainingMatcher(args.data),
  });
}

/** Typed mock model accessor for meetingRecord (SRS 2.4). */
type MockMeetingRecordModel = {
  findUnique: jest.Mock;
  findMany: jest.Mock;
  create: jest.Mock;
  count: jest.Mock;
};

export const getMeetingRecordMock = (mock: unknown): MockMeetingRecordModel =>
  (mock as { meetingRecord: MockMeetingRecordModel }).meetingRecord;

/** Default term ID used in tests (matches migration seed). */
export const DEFAULT_ACTIVE_TERM_ID = "term-default-2024-2026";

export const createMockCommittee = (
  overrides: Partial<CommitteeListWithMembers> = {},
): CommitteeListWithMembers =>
  ({
    id: 1,
    cityTown: "Test City",
    legDistrict: 1,
    electionDistrict: 1,
    termId: DEFAULT_ACTIVE_TERM_ID,
    term: { id: DEFAULT_ACTIVE_TERM_ID, label: "2024–2026" },
    memberships: [
      { ...createMockMembership(), voterRecord: createMockVoterRecord() },
    ],
    ...overrides,
  }) as CommitteeListWithMembers;

export const createMockVoterRecord = (
  overrides: Partial<VoterRecord> = {},
): VoterRecord =>
  ({
    VRCNUM: "TEST123456",
    latestRecordEntryYear: 2024,
    latestRecordEntryNumber: 1,
    firstName: "John",
    lastName: "Doe",
    committeeId: 1,
    // Optional fields with sensible defaults for testing
    street: "123 Test St",
    city: "Test City",
    state: "NY",
    zipCode: "12345",
    party: "DEM",
    countyLegDistrict: "1",
    stateAssmblyDistrict: "1",
    stateSenateDistrict: "1",
    congressionalDistrict: "1",
    townCode: "001",
    electionDistrict: 1,
    ...overrides,
  }) as VoterRecord;

export const createMockCommitteeRequest = (
  overrides: Partial<CommitteeRequest> = {},
): CommitteeRequest =>
  ({
    id: 1,
    committeeListId: 1,
    addVoterRecordId: "TEST123456",
    removeVoterRecordId: null,
    requestNotes: "Test request",
    ...overrides,
  }) as CommitteeRequest;

export const createMockGovernanceConfig = (
  overrides: Partial<CommitteeGovernanceConfig> = {},
): CommitteeGovernanceConfig =>
  ({
    id: "mcdc-default",
    requiredPartyCode: "DEM",
    maxSeatsPerLted: 4,
    requireAssemblyDistrictMatch: true,
    nonOverridableIneligibilityReasons: [],
    exitReportInstructions: null,
    updatedAt: new Date("2024-01-01"),
    ...overrides,
  }) as CommitteeGovernanceConfig;

/** Full EligibilityFlag row: a PENDING flag on the default membership. */
export const createMockEligibilityFlag = (
  overrides: Partial<EligibilityFlag> = {},
): EligibilityFlag => ({
  id: "flag-test-id-001",
  membershipId: "membership-test-id-001",
  committeeListId: 1,
  voterRecordId: "TEST123456",
  termId: DEFAULT_ACTIVE_TERM_ID,
  reason: "PARTY_MISMATCH",
  status: "PENDING",
  details: null,
  sourceReportId: null,
  reviewedById: null,
  reviewedAt: null,
  createdAt: new Date("2024-01-01"),
  updatedAt: new Date("2024-01-01"),
  ...overrides,
});

/** Full CommitteeTerm row, as `getActiveTerm` resolves it. */
export const createMockCommitteeTerm = (
  overrides: Partial<CommitteeTerm> = {},
): CommitteeTerm => ({
  id: DEFAULT_ACTIVE_TERM_ID,
  label: "2024–2026",
  startDate: new Date("2024-01-01"),
  endDate: new Date("2026-12-31"),
  isActive: true,
  createdAt: new Date("2024-01-01"),
  ...overrides,
});

/** Full CommitteeList row, as `committeeList.upsert`/`findUnique` resolve it. */
export const createMockCommitteeListRow = (
  overrides: Partial<CommitteeList> = {},
): CommitteeList => ({
  id: 1,
  cityTown: "TEST CITY",
  legDistrict: 1,
  electionDistrict: 1,
  termId: DEFAULT_ACTIVE_TERM_ID,
  ltedWeight: null,
  ...overrides,
});

/**
 * Prisma delegate mocks are typed against whole model rows, while production
 * code reads narrow `select`ed shapes. This is the one place that gap is cast:
 * name the shape so the fixture is still checked, e.g.
 * `selectedRow<{ id: number }>({ id: 101 })`.
 */
export const selectedRow = <Shape>(row: Shape): never => row as never;

/**
 * Same gap, for `mockImplementation`: a delegate's implementation is typed to
 * return the fluent client (`Prisma__XClient`), which a plain promise is not.
 */
export const resolvesTo = <Shape>(row: Shape): never =>
  Promise.resolve(row) as never;

/** The written fields activateMembershipInSeat reads back from the row to flag the seat. */
function writtenMembershipFields(data: object): Partial<MockMembership> {
  const written: Record<string, unknown> = { ...data };
  const { voterRecordId, committeeListId, termId, seatNumber, membershipType } =
    written;
  return {
    ...(typeof voterRecordId === "string" ? { voterRecordId } : {}),
    ...(typeof committeeListId === "number" ? { committeeListId } : {}),
    ...(typeof termId === "string" ? { termId } : {}),
    ...(typeof seatNumber === "number" || seatNumber === null
      ? { seatNumber }
      : {}),
    ...(membershipType === "PETITIONED" || membershipType === "APPOINTED"
      ? { membershipType }
      : {}),
    ...(written.status === "ACTIVE" ? { status: "ACTIVE" as const } : {}),
  };
}

/**
 * Makes committeeMembership.create/update resolve to the row they wrote (on top of
 * `base`, e.g. the existing row's committee and term). activateMembershipInSeat reads the
 * written row back to decide whether to flag its seat, so a fixed or undefined resolution
 * would hide that write. A test's own mockResolvedValue still overrides this.
 */
export function echoMembershipWrites(base: Partial<MockMembership> = {}): void {
  prismaMock.committeeMembership.create.mockImplementation(
    (args: Prisma.CommitteeMembershipCreateArgs) =>
      resolvesTo<MockMembership>(
        createMockMembership({ ...base, ...writtenMembershipFields(args.data) }),
      ),
  );
  prismaMock.committeeMembership.update.mockImplementation(
    (args: Prisma.CommitteeMembershipUpdateArgs) =>
      resolvesTo<MockMembership>(
        createMockMembership({
          ...base,
          ...(typeof args.where.id === "string" ? { id: args.where.id } : {}),
          ...writtenMembershipFields(args.data),
        }),
      ),
  );
}

/**
 * Mocks voterRecord + committeeList for membership audit subject snapshots.
 * Matches createMockMembership defaults (committeeListId 1, DEFAULT_ACTIVE_TERM_ID).
 */
export function setupMembershipAuditSubjectMocks(prismaMock: unknown): void {
  (
    prismaMock as { voterRecord: { findUnique: jest.Mock } }
  ).voterRecord.findUnique.mockResolvedValue(
    createMockVoterRecord({ party: "DEM", stateAssmblyDistrict: "1" }),
  );
  (
    prismaMock as { committeeList: { findUnique: jest.Mock } }
  ).committeeList.findUnique.mockResolvedValue({
    id: 1,
    cityTown: "Test City",
    legDistrict: 1,
    electionDistrict: 1,
    term: { id: DEFAULT_ACTIVE_TERM_ID, label: "2024–2026" },
  });
}

/**
 * Mocks Prisma so validateEligibility passes (SRS §2.1): voter exists with matching party/AD,
 * crosswalk matches, under capacity, not in another committee.
 * Use in committee add/requestAdd/handleRequest tests. For requestAdd, override
 * committeeList.findUnique with an implementation that returns the committee for the route's
 * composite-key lookup and list fields for eligibility's id lookup.
 */
export function setupEligibilityPass(prismaMock: unknown): void {
  setupMembershipAuditSubjectMocks(prismaMock);
  (
    prismaMock as { ltedDistrictCrosswalk: { findUnique: jest.Mock } }
  ).ltedDistrictCrosswalk.findUnique.mockResolvedValue({
    stateAssemblyDistrict: "1",
  });
  getMembershipMock(prismaMock).count.mockResolvedValue(0);
  getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
}

/**
 * The Prisma reads a roster import makes before it decides anything: nobody
 * seated anywhere, and every VRCNUM the roster names resolvable in the voter
 * file. Suites layer their own fixtures on top by re-mocking individual
 * delegates after calling this.
 */
export function setupRosterImportPrismaMocks(prismaMock: unknown): void {
  const mock = prismaMock as {
    $queryRaw: jest.Mock;
    voterRecord: { findMany: jest.Mock };
  };
  mock.$queryRaw.mockResolvedValue([]);
  mock.voterRecord.findMany.mockImplementation(
    (args?: { where?: { VRCNUM?: { in?: string[] } } }) =>
      resolvesTo(
        (args?.where?.VRCNUM?.in ?? []).map((VRCNUM) =>
          createMockVoterRecord({ VRCNUM }),
        ),
      ),
  );
  getMembershipMock(prismaMock).findMany.mockResolvedValue([]);
  getMembershipMock(prismaMock).findFirst.mockResolvedValue(null);
  getMembershipMock(prismaMock).findUnique.mockResolvedValue(null);
  getMembershipMock(prismaMock).count.mockResolvedValue(0);
  getAuditLogMock(prismaMock).create.mockResolvedValue({});
}

// Test request factory
export const createMockRequest = <T = Record<string, unknown>>(
  body: T = {} as T,
  searchParams: Record<string, string> = {},
  options: {
    method?: string;
    headers?: Record<string, string>;
  } = {},
): NextRequest => {
  const url = new URL("http://localhost:3000/api/test");

  // Add search params
  Object.entries(searchParams).forEach(([key, value]) => {
    url.searchParams.set(key, value);
  });

  const method = options.method ?? "POST";
  const defaultHeaders = {
    "Content-Type": "application/json",
  };

  // Only include body for non-GET/HEAD requests
  const requestInit: NextRequestInit = {
    method,
    headers: {
      ...defaultHeaders,
      ...options.headers,
    },
  };

  if (method !== "GET" && method !== "HEAD") {
    try {
      requestInit.body = JSON.stringify(body);
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      throw new Error(`Request body is not serializable: ${errorMessage}`);
    }
  }

  const request = new NextRequest(url, requestInit);

  return request;
};

// Test response helpers
export const expectSuccessResponse = async <
  T extends Record<string, unknown> | unknown[] = Record<string, unknown>,
>(
  response: MockResponse<T>,
  expectedData?: T,
  expectedStatus = 200,
): Promise<void> => {
  expect(response.status).toBe(expectedStatus);
  if (expectedData !== undefined) {
    const json = (await response.json()) as unknown as T;
    expect(json).toEqual(expectedData);
  }
};

export const expectErrorResponse = async (
  response: MockResponse,
  expectedStatus: number,
  expectedError?: string,
): Promise<void> => {
  expect(response.status).toBe(expectedStatus);
  if (expectedError !== undefined) {
    const json = (await response.json()) as unknown as Record<string, unknown>;

    // Validate response structure
    if (typeof json !== "object" || json === null) {
      throw new Error("Response is not a valid JSON object");
    }

    if (!("error" in json) || typeof json.error !== "string") {
      throw new Error("Response does not contain a valid error field");
    }

    expect(json.error).toBe(expectedError);

    // For validation errors (422 status with "Invalid request data"), expect success: false
    if (expectedStatus === 422 && expectedError === "Invalid request data") {
      if (!("success" in json) || typeof json.success !== "boolean") {
        throw new Error("Response does not contain a valid success field");
      }
      expect(json.success).toBe(false);
    }
  }
};

// Prisma query object helpers

/**
 * Expected args for `prisma.committeeList.findUnique` in the fetchCommitteeList route (SRS 1.2).
 * Returns active memberships with voterRecord included.
 */
export const createCommitteeFindUniqueArgs = (
  overrides: {
    cityTown?: string;
    legDistrict?: number;
    electionDistrict?: number;
    termId?: string;
  } = {},
) => {
  const termId = overrides.termId ?? DEFAULT_ACTIVE_TERM_ID;
  return {
    where: {
      cityTown_legDistrict_electionDistrict_termId: {
        cityTown: overrides.cityTown ?? "Test City",
        legDistrict: overrides.legDistrict ?? 1,
        electionDistrict: overrides.electionDistrict ?? 1,
        termId,
      },
    },
    include: {
      memberships: {
        where: { status: "ACTIVE", termId },
        include: { voterRecord: true },
      },
      seats: { orderBy: { seatNumber: "asc" } },
    },
  };
};

/** Where clause only, for routes that don't use include (e.g. remove). */
export const createCommitteeFindUniqueWhereArgs = (
  overrides: {
    cityTown?: string;
    legDistrict?: number;
    electionDistrict?: number;
    termId?: string;
  } = {},
) => ({
  where: {
    cityTown_legDistrict_electionDistrict_termId: {
      cityTown: overrides.cityTown ?? "Test City",
      legDistrict: overrides.legDistrict ?? 1,
      electionDistrict: overrides.electionDistrict ?? 1,
      termId: overrides.termId ?? DEFAULT_ACTIVE_TERM_ID,
    },
  },
  include: { term: { select: { id: true, label: true } } },
});

/**
 * Expected args for `prisma.committeeList.upsert` in the add route (SRS 1.2).
 * The member connection is now handled separately via CommitteeMembership.create,
 * so the upsert only creates/finds the CommitteeList record.
 */
export const createCommitteeUpsertArgs = (
  overrides: {
    cityTown?: string;
    legDistrict?: number;
    electionDistrict?: number;
    termId?: string;
  } = {},
) => ({
  where: {
    cityTown_legDistrict_electionDistrict_termId: {
      cityTown: overrides.cityTown ?? "Test City",
      legDistrict: overrides.legDistrict ?? 1,
      electionDistrict: overrides.electionDistrict ?? 1,
      termId: overrides.termId ?? DEFAULT_ACTIVE_TERM_ID,
    },
  },
  update: {},
  create: {
    cityTown: overrides.cityTown ?? "Test City",
    legDistrict: overrides.legDistrict ?? 1,
    electionDistrict: overrides.electionDistrict ?? 1,
    termId: overrides.termId ?? DEFAULT_ACTIVE_TERM_ID,
  },
  include: { term: { select: { id: true, label: true } } },
});

export const createVoterRecordUpdateArgs = (
  overrides: {
    memberId?: string;
    committeeId?: number | null;
  } = {},
) => ({
  where: { VRCNUM: overrides.memberId ?? "TEST123456" },
  data: {
    committeeId: overrides.committeeId ?? null,
  },
});

export const createCommitteeRequestCreateArgs = (
  overrides: {
    committeeListId?: number;
    addVoterRecordId?: string | null | undefined;
    removeVoterRecordId?: string | null | undefined;
    requestNotes?: string | undefined;
  } = {},
) => {
  return {
    data: {
      committeeListId: overrides.committeeListId ?? 1,
      ...(overrides.addVoterRecordId !== undefined && {
        addVoterRecordId: overrides.addVoterRecordId,
      }),
      ...(overrides.removeVoterRecordId !== undefined && {
        removeVoterRecordId: overrides.removeVoterRecordId,
      }),
      ...(overrides.requestNotes !== undefined && {
        requestNotes: overrides.requestNotes,
      }),
    },
  };
};

// Shared validation test data
export const validationTestCases: {
  missingFields: CommitteeValidationTestCase[];
  invalidNumeric: CommitteeValidationTestCase[];
  invalidElectionDistrict: CommitteeValidationTestCase[];
  invalidRequestNotes: Array<{
    field: "requestNotes";
    value: string;
    expectedError: string;
  }>;
} = {
  missingFields: [
    { field: "cityTown", value: "", expectedError: "Invalid request data" },
    { field: "legDistrict", value: "", expectedError: "Invalid request data" },
    {
      field: "electionDistrict",
      value: "",
      expectedError: "Invalid request data",
    },
    { field: "memberId", value: "", expectedError: "Invalid request data" },
  ],
  invalidNumeric: [
    {
      field: "legDistrict",
      value: "invalid",
      expectedError: "Invalid request data",
    },
    {
      field: "legDistrict",
      value: "1.5",
      expectedError: "Invalid request data",
    },
    {
      field: "legDistrict",
      value: "-1",
      expectedError: "Invalid request data",
    },
    {
      field: "legDistrict",
      value: "0",
      expectedError: "Invalid request data",
    },
  ],
  invalidElectionDistrict: [
    {
      field: "electionDistrict",
      value: "1.5",
      expectedError: "Invalid request data",
    },
    {
      field: "electionDistrict",
      value: "invalid",
      expectedError: "Invalid request data",
    },
    {
      field: "electionDistrict",
      value: "-1",
      expectedError: "Invalid request data",
    },
  ],
  invalidRequestNotes: [
    {
      field: "requestNotes",
      value: "a".repeat(1001),
      expectedError: "Invalid request data",
    },
  ],
};

// Shared authentication test data
export const authTestCases = {
  unauthenticated: {
    session: null,
    expectedStatus: 401,
    expectedError: "Please log in",
  },
  insufficientPrivileges: [
    {
      privilegeLevel: PrivilegeLevel.ReadAccess,
      expectedStatus: 403,
      expectedError: "User does not have sufficient privilege",
    },
    {
      privilegeLevel: PrivilegeLevel.RequestAccess,
      expectedStatus: 403,
      expectedError: "User does not have sufficient privilege",
    },
  ],
};

/** Privilege level or "Authenticated" (any valid session, no privilege check). */
export type AuthLevel = PrivilegeLevel | "Authenticated";

// Authentication test configuration types
export interface AuthTestConfig {
  endpointName: string;
  requiredPrivilege: AuthLevel;
  mockRequest: () => NextRequest;
  mockData?: Record<string, unknown>;
}

export interface AuthTestCase {
  description: string;
  session: Session | null;
  hasPrivilege: boolean;
  expectedStatus: number;
  expectedError: string;
}

// Authentication test case generators
export const createUnauthenticatedTestCase = (): AuthTestCase => ({
  description: "should return 401 when user is not authenticated",
  session: null,
  hasPrivilege: false,
  expectedStatus: 401,
  expectedError: "Please log in",
});

export const createInsufficientPrivilegeTestCases = (
  requiredPrivilege: PrivilegeLevel,
): AuthTestCase[] => {
  const insufficientLevels = Object.values(PrivilegeLevel).filter(
    (level) => level !== requiredPrivilege && level !== PrivilegeLevel.Admin,
  );

  return insufficientLevels.map((privilegeLevel) => ({
    description: `should return 403 when user has ${privilegeLevel} privileges but needs ${requiredPrivilege}`,
    session: createMockSession({ user: { privilegeLevel } }),
    hasPrivilege: false,
    expectedStatus: 403,
    expectedError: "User does not have sufficient privilege",
  }));
};

export const createAuthenticatedTestCase = (
  privilegeLevel: PrivilegeLevel = PrivilegeLevel.Admin,
  successStatus = 200,
): AuthTestCase => ({
  description: `should succeed when user has ${privilegeLevel} privileges`,
  session: createMockSession({ user: { privilegeLevel } }),
  hasPrivilege: true,
  expectedStatus: successStatus,
  expectedError: "",
});

// Shared authentication test runner
export const runAuthTest = async (
  testCase: AuthTestCase,
  handler: (request: NextRequest) => Promise<Response>,
  mockRequest: NextRequest,
  mockAuthSession: (session: Session | null) => void,
  mockHasPrivilege: (granted: boolean) => void,
  setupMocks?: () => void,
): Promise<void> => {
  // Arrange
  mockAuthSession(testCase.session);
  mockHasPrivilege(testCase.hasPrivilege);

  // Setup additional mocks for successful cases if provided
  if (
    testCase.expectedStatus >= 200 &&
    testCase.expectedStatus < 300 &&
    setupMocks
  ) {
    setupMocks();
  }

  // Act
  const response = await handler(mockRequest);

  // Assert
  if (testCase.expectedStatus >= 200 && testCase.expectedStatus < 300) {
    await expectSuccessResponse(response, undefined, testCase.expectedStatus);
  } else {
    await expectErrorResponse(
      response,
      testCase.expectedStatus,
      testCase.expectedError,
    );
  }
};

// Parameterized authentication test suite generator
export const createAuthTestSuite = (
  config: AuthTestConfig,
  handler: (request: NextRequest) => Promise<Response>,
  mockAuthSession: (session: Session | null) => void,
  mockHasPrivilege: (granted: boolean) => void,
  setupMocks?: () => void,
  successStatus = 200,
): Array<{
  description: string;
  testCase: AuthTestCase;
  runTest: () => Promise<void>;
}> => {
  const insufficientCases =
    config.requiredPrivilege === "Authenticated"
      ? []
      : createInsufficientPrivilegeTestCases(config.requiredPrivilege);
  const successPrivilege =
    config.requiredPrivilege === "Authenticated"
      ? PrivilegeLevel.ReadAccess
      : config.requiredPrivilege;
  const testCases: AuthTestCase[] = [
    createUnauthenticatedTestCase(),
    ...insufficientCases,
    createAuthenticatedTestCase(successPrivilege, successStatus),
  ];

  return testCases.map((testCase) => ({
    description: testCase.description,
    testCase,
    runTest: () =>
      runAuthTest(
        testCase,
        handler,
        config.mockRequest(),
        mockAuthSession,
        mockHasPrivilege,
        setupMocks,
      ),
  }));
};

// Helper function to create parameterized validation tests
export const createValidationTestSuite = (
  testCases: CommitteeValidationTestCase[],
  createInvalidData: (
    field: keyof CommitteeData,
    value: string,
  ) => Partial<CommitteeData>,
  expectedStatus = 422,
) => {
  return testCases.map(({ field, value, expectedError }) => ({
    description: `missing or invalid ${field}`,
    requestData: createInvalidData(field, value),
    expectedStatus,
    expectedError,
  }));
};

// Helper function to parse numeric values consistently in tests
export const parseNumericValue = (value: string | number): number => {
  if (typeof value === "number") {
    return value;
  }
  return parseInt(value, 10);
};
