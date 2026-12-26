// Optional: configure or set up a testing framework before each test.
// If you delete this file, remove `setupFilesAfterEnv` from `jest.config.js`

import "@testing-library/jest-dom";
import { mockDeep, mockReset } from "jest-mock-extended";
import type { PrismaClient } from "@prisma/client";
import type * as PrismaClientModule from "@prisma/client";
import type { Session } from "next-auth";
import { auth } from "~/auth";
import { hasPrivilegeFor } from "~/lib/utils";
import type * as UtilsModule from "~/lib/utils";

// Mock Next.js modules
jest.mock("next/server", () => ({
  NextRequest: jest.fn().mockImplementation(
    (
      url: string,
      options: {
        body?: unknown;
        method?: string;
        headers?: Record<string, string>;
      } = {},
    ) => {
      const u = new URL(url, "http://localhost");
      const headers = new Headers(options.headers ?? {});
      const body: unknown =
        typeof options.body === "string"
          ? (() => {
              try {
                return JSON.parse(options.body) as unknown;
              } catch {
                return {} as unknown;
              }
            })()
          : (options.body ?? {});
      return {
        url: u.href,
        method: options.method ?? "GET",
        headers,
        nextUrl: {
          searchParams: u.searchParams,
        },
        json: () => Promise.resolve(body),
      };
    },
  ),
  NextResponse: class NextResponse {
    status: number;
    ok: boolean;
    headers: Headers;
    body: BodyInit | null;

    constructor(
      body?: BodyInit | null,
      init?: { status?: number; headers?: Record<string, string> },
    ) {
      this.body = body ?? null;
      const status = init?.status ?? 200;
      this.status = status;
      this.ok = status >= 200 && status < 300;
      this.headers = new Headers(init?.headers);
    }

    async text() {
      return this.body != null ? String(this.body) : "";
    }

    async json() {
      const t = await this.text();
      try {
        return JSON.parse(t) as unknown;
      } catch {
        return null;
      }
    }

    static json(
      data: unknown,
      init?: { status?: number; headers?: Record<string, string> },
    ) {
      const status = init?.status ?? 200;
      const headers = new Headers({
        "content-type": "application/json",
        ...(init?.headers ?? {}),
      });
      const cookieJar = new Map<
        string,
        { value: string; httpOnly?: boolean; sameSite?: string; maxAge?: number }
      >();

      return {
        status,
        ok: status >= 200 && status < 300,
        headers,
        cookies: {
          set(
            name: string,
            value: string,
            options?: {
              httpOnly?: boolean;
              sameSite?: string;
              maxAge?: number;
              path?: string;
              secure?: boolean;
            },
          ) {
            cookieJar.set(name, {
              value,
              httpOnly: options?.httpOnly,
              sameSite: options?.sameSite,
              maxAge: options?.maxAge,
            });
            const parts = [
              `${name}=${value}`,
              `Path=${options?.path ?? "/"}`,
            ];
            if (options?.httpOnly) parts.push("HttpOnly");
            if (options?.sameSite) parts.push(`SameSite=${options.sameSite}`);
            if (options?.maxAge != null) parts.push(`Max-Age=${String(options.maxAge)}`);
            if (options?.secure) parts.push("Secure");
            headers.append("Set-Cookie", parts.join("; "));
          },
          get(name: string) {
            const entry = cookieJar.get(name);
            if (!entry) return undefined;
            return {
              name,
              value: entry.value,
              httpOnly: entry.httpOnly ?? false,
            };
          },
        },
        json: async () => data,
        text: async () => JSON.stringify(data),
      };
    }

    static redirect(url: string, init?: { status?: number }) {
      return {
        status: init?.status ?? 307,
        headers: new Headers([["location", url]]),
      };
    }
  },
}));

// Mock Next.js auth
jest.mock("~/auth", () => ({
  auth: jest.fn(),
}));

// Sentry reports nothing in unit tests; `captureException` is a jest.fn so
// tests can assert on what a route reports.
jest.mock("@sentry/nextjs", () => ({
  ...jest.requireActual<Record<string, unknown>>("@sentry/nextjs"),
  captureException: jest.fn(),
}));

// Unit tests never reach R2: every s3Utils call is a jest.fn (the real module
// also throws at import without R2 credentials). Tests that care set results
// with `jest.mocked(...)`, or mock the module themselves.
jest.mock("~/lib/s3Utils", () => ({
  ON_DEMAND_READ_URL_TTL_SECONDS: 300,
  getPresignedReadUrl: jest.fn(async () => "https://r2.test/read"),
  getPresignedUploadUrl: jest.fn(async () => "https://r2.test/upload"),
  getPresignedSizedUploadUrl: jest.fn(async () => "https://r2.test/upload"),
  getFileMetadata: jest.fn(async () => null),
  headObject: jest.fn(async () => null),
  readObjectPrefix: jest.fn(async () => new Uint8Array()),
  copyObject: jest.fn(async () => "copied"),
  deleteObject: jest.fn(async () => undefined),
}));

// Mock Prisma client with jest-mock-extended for type safety
const prismaMock = mockDeep<PrismaClient>();

jest.mock("~/lib/prisma", () => ({
  __esModule: true,
  default: prismaMock,
}));

// Mock @prisma/client to provide error classes and pre-migration enum stubs
jest.mock("@prisma/client", () => {
  const actual: typeof PrismaClientModule =
    jest.requireActual("@prisma/client");
  return {
    ...actual,
    // Pre-migration enum stubs — remove after `prisma migrate dev && prisma generate`
    RemovalReason: {
      PARTY_CHANGE: "PARTY_CHANGE",
      MOVED_OUT_OF_DISTRICT: "MOVED_OUT_OF_DISTRICT",
      INACTIVE_REGISTRATION: "INACTIVE_REGISTRATION",
      DECEASED: "DECEASED",
      OTHER: "OTHER",
    },
    AuditAction: {
      MEMBER_SUBMITTED: "MEMBER_SUBMITTED",
      MEMBER_REJECTED: "MEMBER_REJECTED",
      MEMBER_CONFIRMED: "MEMBER_CONFIRMED",
      MEMBER_ACTIVATED: "MEMBER_ACTIVATED",
      MEMBER_RESIGNED: "MEMBER_RESIGNED",
      MEMBER_REMOVED: "MEMBER_REMOVED",
      PETITION_RECORDED: "PETITION_RECORDED",
      MEETING_CREATED: "MEETING_CREATED",
      REPORT_GENERATED: "REPORT_GENERATED",
      TERM_CREATED: "TERM_CREATED",
      TERM_UPDATED: "TERM_UPDATED",
      GOVERNANCE_CONFIG_UPDATED: "GOVERNANCE_CONFIG_UPDATED",
      JURISDICTION_ASSIGNED: "JURISDICTION_ASSIGNED",
      JURISDICTION_REMOVED: "JURISDICTION_REMOVED",
      DISCREPANCY_RESOLVED: "DISCREPANCY_RESOLVED",
      DISCREPANCY_ACCEPTED: "DISCREPANCY_ACCEPTED",
      DISCREPANCY_REJECTED: "DISCREPANCY_REJECTED",
      DISCREPANCY_UNDONE: "DISCREPANCY_UNDONE",
      CROSSWALK_IMPORTED: "CROSSWALK_IMPORTED",
      WEIGHTED_TABLE_IMPORTED: "WEIGHTED_TABLE_IMPORTED",
      OFFICE_NAMES_BULK_CREATED: "OFFICE_NAMES_BULK_CREATED",
      ELECTION_DATES_BULK_CREATED: "ELECTION_DATES_BULK_CREATED",
      OFFICE_NAME_CREATED: "OFFICE_NAME_CREATED",
      OFFICE_NAME_DELETED: "OFFICE_NAME_DELETED",
      ELECTION_DATE_CREATED: "ELECTION_DATE_CREATED",
      ELECTION_DATE_DELETED: "ELECTION_DATE_DELETED",
      ELECTION_DATE_UPDATED: "ELECTION_DATE_UPDATED",
      VALUE_ALIAS_CREATED: "VALUE_ALIAS_CREATED",
      VALUE_ALIAS_DELETED: "VALUE_ALIAS_DELETED",
      MEMBER_EXIT_REPORTED: "MEMBER_EXIT_REPORTED",
      MEMBER_EXIT_REPORT_REJECTED: "MEMBER_EXIT_REPORT_REJECTED",
    },
    DiscrepancyResolution: {
      ACCEPTED: "ACCEPTED",
      ACCEPTED_WITH_ADDRESS: "ACCEPTED_WITH_ADDRESS",
      REJECTED: "REJECTED",
    },
    Prisma: {
      ...actual.Prisma,
      PrismaClientKnownRequestError: class extends Error {
        code: string;
        clientVersion?: string;
        meta?: unknown;
        constructor(
          message: string,
          opts: { code: string; clientVersion?: string; meta?: unknown },
        ) {
          super(message);
          this.name = "PrismaClientKnownRequestError";
          this.code = opts.code;
          this.clientVersion = opts.clientVersion;
          this.meta = opts.meta;
        }
      },
    },
  };
});

// Mock utility functions
jest.mock("~/lib/utils", () => {
  const actual: typeof UtilsModule =
    jest.requireActual("~/lib/utils");
  return {
    ...actual,
    hasPrivilegeFor: jest.fn(),
  };
});

// Mock ResizeObserver for components that use it
class MockResizeObserver {
  observe = jest.fn();
  unobserve = jest.fn();
  disconnect = jest.fn();
}

global.ResizeObserver = MockResizeObserver as typeof ResizeObserver;

// Mock console.error to suppress error logs during tests
const originalConsoleError = console.error;
beforeAll(() => {
  console.error = jest.fn();
});

afterAll(() => {
  console.error = originalConsoleError;
});

// Global test utilities
globalThis.mockPrisma = prismaMock;
const mockedAuth = jest.mocked(auth) as unknown as jest.MockedFunction<
  () => Promise<Session | null>
>;
globalThis.mockAuth = mockedAuth;
const mockedHasPrivilegeFor = jest.mocked(hasPrivilegeFor);
globalThis.mockHasPrivilegeFor = mockedHasPrivilegeFor;

// Default active term for committee tests (SRS §5.1)
const DEFAULT_ACTIVE_TERM = {
  id: "term-default-2024-2026",
  label: "2024–2026",
  startDate: new Date("2024-01-01"),
  endDate: new Date("2026-12-31"),
  isActive: true,
  createdAt: new Date(),
};

// Reset mocks before each test
beforeEach(() => {
  mockReset(prismaMock);
  mockedAuth.mockReset();
  mockedHasPrivilegeFor.mockReset();
  // Mock active term for routes that call getActiveTermId()
  (prismaMock.committeeTerm as { findFirst: jest.Mock }).findFirst =
    jest.fn().mockResolvedValue(DEFAULT_ACTIVE_TERM);
  // Mock governance config for routes that call getGovernanceConfig()
  (prismaMock.committeeGovernanceConfig as { findFirst: jest.Mock }).findFirst =
    jest.fn().mockResolvedValue({
      id: "mcdc-default",
      requiredPartyCode: "DEM",
      maxSeatsPerLted: 4,
      requireAssemblyDistrictMatch: true,
      nonOverridableIneligibilityReasons: [],
      exitReportInstructions: null,
      updatedAt: new Date("2024-01-01"),
    });
  // Pre-migration: CommitteeMembership is not yet in PrismaClient types.
  // Inject a mock object so tests can access it via getMembershipMock(prismaMock).
  // After `prisma migrate dev && prisma generate`, this block can be removed.
  (
    prismaMock as unknown as {
      committeeMembership: {
        findUnique: jest.Mock;
        findFirst: jest.Mock;
        findMany: jest.Mock;
        count: jest.Mock;
        create: jest.Mock;
        update: jest.Mock;
        updateMany: jest.Mock;
      };
      seat: {
        count: jest.Mock;
        findMany: jest.Mock;
        createMany: jest.Mock;
      };
      auditLog: {
        create: jest.Mock;
      };
    }
  ).committeeMembership = {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
    count: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  (
    prismaMock as unknown as {
      seat: {
        count: jest.Mock;
        findMany: jest.Mock;
        findUnique: jest.Mock;
        createMany: jest.Mock;
        deleteMany: jest.Mock;
        update: jest.Mock;
        updateMany: jest.Mock;
      };
    }
  ).seat = {
    count: jest.fn().mockResolvedValue(4), // ensureSeatsExist: already has max seats
    findMany: jest.fn().mockResolvedValue([]),
    findUnique: jest.fn(),
    createMany: jest.fn().mockResolvedValue({ count: 4 }),
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 4 }),
  };
  // auditLog keeps its typed deep-mock delegates; only the read defaults are set.
  prismaMock.auditLog.findMany.mockResolvedValue([]);
  prismaMock.auditLog.findUnique.mockResolvedValue(null);
  prismaMock.auditLog.count.mockResolvedValue(0);
  (
    prismaMock as unknown as {
      eligibilityFlag: {
        count: jest.Mock;
        groupBy: jest.Mock;
        findUnique: jest.Mock;
        findMany: jest.Mock;
        createMany: jest.Mock;
        update: jest.Mock;
        updateMany: jest.Mock;
      };
    }
  ).eligibilityFlag = {
    count: jest.fn().mockResolvedValue(0),
    groupBy: jest.fn().mockResolvedValue([]),
    findUnique: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
    createMany: jest.fn().mockResolvedValue({ count: 0 }),
    update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  // SRS 2.4 — MeetingRecord mock
  (
    prismaMock as unknown as {
      meetingRecord: {
        findUnique: jest.Mock;
        findMany: jest.Mock;
        create: jest.Mock;
        count: jest.Mock;
      };
    }
  ).meetingRecord = {
    findUnique: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
  };
  (prismaMock.$transaction as jest.Mock).mockImplementation(
    async (arg: unknown): Promise<unknown> => {
      if (typeof arg === "function") {
        return (arg as (tx: PrismaClient) => Promise<unknown>)(prismaMock);
      }
      if (Array.isArray(arg)) {
        return Promise.all(arg as Promise<unknown>[]);
      }
      return arg;
    },
  );
});

// Radix Select uses pointer capture and scrollIntoView, which jsdom lacks.
if (typeof Element !== "undefined") {
  const stubs: Partial<Record<keyof Element, () => unknown>> = {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  };
  for (const [name, stub] of Object.entries(stubs)) {
    if (!(name in Element.prototype)) {
      Object.defineProperty(Element.prototype, name, {
        value: stub,
        configurable: true,
        writable: true,
      });
    }
  }
}
