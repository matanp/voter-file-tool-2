/**
 * PostgreSQL-backed proof of four small membership write fixes
 * (committee-membership-review ticket 11):
 * 1. a member who leaves ACTIVE takes their pending eligibility flags with them;
 * 2. a resubmitted candidate doesn't keep an earlier cycle's meeting;
 * 3. a petition outcome on a resigned or removed row starts a clean cycle;
 * 4. an unknown voter in petition results is a 404 that names it.
 *
 * Needs a database built by `prisma migrate deploy`. Run with
 * `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import { PrivilegeLevel, type Prisma, type PrismaClient } from "@prisma/client";
import type { NextRequest } from "next/server";
import type * as Eligibility from "~/lib/eligibility";
import { SYSTEM_USER_ID } from "~/lib/auditLog";

const ADMIN_ID = "pg-wf-admin";

jest.mock("~/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "pg-wf-admin", privilegeLevel: "Admin" },
  }),
}));

// The remove route imports letter storage, whose module reads R2 env at load. No letter is
// stored here, so stub it rather than need R2 credentials in CI.
jest.mock("~/lib/s3Utils", () => ({
  copyObject: jest.fn(),
  deleteObject: jest.fn(),
  getPresignedReadUrl: jest.fn(),
  getPresignedSizedUploadUrl: jest.fn(),
  headObject: jest.fn(),
  readObjectPrefix: jest.fn(),
  ON_DEMAND_READ_URL_TTL_SECONDS: 300,
}));

// Voter-file eligibility (party, district, import recency) isn't under test.
jest.mock("~/lib/eligibility", () => {
  const actual = jest.requireActual<typeof Eligibility>("~/lib/eligibility");
  return {
    ...actual,
    validateEligibility: jest.fn(async () => ({
      eligible: true,
      hardStops: [],
      warnings: [],
    })),
  };
});

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-wf-term";
const TOWN = "PG WF TOWN";

function jsonRequest(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest;
}

type RouteModule = {
  POST: (req: NextRequest, context?: unknown) => Promise<Response>;
};

describePg("Membership write fixes (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let committeeListId: number;
  let meetingRecordId: string;

  async function call(path: string, body: unknown, context?: unknown) {
    const { POST } = (await import(path)) as RouteModule;
    const response = await POST(jsonRequest(body), context);
    return {
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
    };
  }

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog", "EligibilityFlag", "CommitteeMembership", "MeetingRecord", "Seat", "CommitteeList", "CommitteeTerm", "CommitteeGovernanceConfig", "VoterRecord", "User" CASCADE`,
    );
    await prisma.user.createMany({
      data: [
        {
          id: ADMIN_ID,
          email: "wf-admin@example.org",
          privilegeLevel: PrivilegeLevel.Admin,
        },
        {
          id: SYSTEM_USER_ID,
          email: "system@example.org",
          privilegeLevel: PrivilegeLevel.Developer,
        },
      ],
    });
    await prisma.committeeGovernanceConfig.create({
      data: {
        id: "pg-wf-governance",
        requiredPartyCode: "DEM",
        maxSeatsPerLted: 2,
      },
    });
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "PG write-fixes term",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
    committeeListId = (
      await prisma.committeeList.create({
        data: {
          cityTown: TOWN,
          legDistrict: 1,
          electionDistrict: 1,
          termId: TERM_ID,
        },
      })
    ).id;
    await prisma.seat.createMany({
      data: [1, 2].map((seatNumber) => ({
        committeeListId,
        termId: TERM_ID,
        seatNumber,
      })),
    });
    meetingRecordId = (
      await prisma.meetingRecord.create({
        data: { meetingDate: new Date("2026-11-05"), createdById: ADMIN_ID },
      })
    ).id;
  });

  let voterCount = 0;
  async function voter() {
    voterCount += 1;
    const VRCNUM = `PGWF${voterCount}`;
    await prisma.voterRecord.create({
      data: {
        VRCNUM,
        firstName: "Test",
        lastName: `Voter${voterCount}`,
        party: "DEM",
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: 1,
      },
    });
    return VRCNUM;
  }

  async function member(
    data: Omit<
      Prisma.CommitteeMembershipUncheckedCreateInput,
      "voterRecordId" | "committeeListId" | "termId"
    >,
  ) {
    return prisma.committeeMembership.create({
      data: {
        voterRecordId: await voter(),
        committeeListId,
        termId: TERM_ID,
        ...data,
      },
    });
  }

  const read = (id: string) =>
    prisma.committeeMembership.findUniqueOrThrow({ where: { id } });

  async function pendingFlag(
    membership: { id: string; voterRecordId: string },
    reason: "PARTY_MISMATCH" | "POSSIBLY_INACTIVE",
  ) {
    return prisma.eligibilityFlag.create({
      data: {
        membershipId: membership.id,
        committeeListId,
        voterRecordId: membership.voterRecordId,
        termId: TERM_ID,
        reason,
        status: "PENDING",
      },
    });
  }

  const flagAudits = (flagId: string) =>
    prisma.auditLog.findMany({
      where: { entityType: "EligibilityFlag", entityId: flagId },
      orderBy: { timestamp: "asc" },
    });

  describe("1. pending eligibility flags end with the membership", () => {
    it("resolves a resigned member's pending flag, with an audit row", async () => {
      const m = await member({
        status: "ACTIVE",
        seatNumber: 1,
        membershipType: "APPOINTED",
        activatedAt: new Date(),
      });
      const flag = await pendingFlag(m, "PARTY_MISMATCH");

      const resign = await call("~/app/api/committee/remove/route", {
        cityTown: TOWN,
        legDistrict: 1,
        electionDistrict: 1,
        memberId: m.voterRecordId,
        action: "RESIGN",
        resignationDateReceived: "2026-12-01",
        resignationMethod: "EMAIL",
      });
      expect(resign.status).toBe(200);

      const after = await prisma.eligibilityFlag.findUniqueOrThrow({
        where: { id: flag.id },
      });
      expect(after.status).toBe("RESOLVED_BY_RESCAN");
      expect(after.details).toMatchObject({
        resolution: "MEMBERSHIP_ENDED",
        membershipStatus: "RESIGNED",
      });
      const audits = await flagAudits(flag.id);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        action: "DISCREPANCY_RESOLVED",
        beforeValue: { status: "PENDING", reason: "PARTY_MISMATCH" },
        afterValue: { status: "RESOLVED_BY_RESCAN", reason: "PARTY_MISMATCH" },
        metadata: expect.objectContaining({
          source: "membership_exit",
          resolution: "MEMBERSHIP_ENDED",
          membershipId: m.id,
          membershipStatus: "RESIGNED",
        }),
      });

      const { countReviewQueues } = await import(
        "~/app/api/lib/reviewQueueCounts"
      );
      expect((await countReviewQueues(TERM_ID)).eligibilityFlags).toBe(0);
    });

    it("confirming one flag confirms it and resolves the member's other pending flag", async () => {
      const m = await member({
        status: "ACTIVE",
        seatNumber: 1,
        membershipType: "APPOINTED",
        activatedAt: new Date(),
      });
      const confirmed = await pendingFlag(m, "PARTY_MISMATCH");
      const other = await pendingFlag(m, "POSSIBLY_INACTIVE");

      const result = await call(
        "~/app/api/admin/eligibility-flags/[id]/review/route",
        { decision: "confirm" },
        { params: Promise.resolve({ id: confirmed.id }) },
      );
      expect(result.status).toBe(200);

      expect(
        await prisma.eligibilityFlag.findUniqueOrThrow({
          where: { id: confirmed.id },
        }),
      ).toMatchObject({ status: "CONFIRMED", reviewedById: ADMIN_ID });
      expect((await flagAudits(confirmed.id)).map((a) => a.afterValue)).toEqual(
        [{ status: "CONFIRMED", reason: "PARTY_MISMATCH" }],
      );
      expect(
        await prisma.eligibilityFlag.findUniqueOrThrow({
          where: { id: other.id },
        }),
      ).toMatchObject({ status: "RESOLVED_BY_RESCAN" });
      expect(await flagAudits(other.id)).toHaveLength(1);
    });

    it("resolves an incumbent's pending flag when they lose a petition", async () => {
      const incumbent = await member({
        status: "ACTIVE",
        seatNumber: 1,
        membershipType: "PETITIONED",
        activatedAt: new Date(),
      });
      const flag = await pendingFlag(incumbent, "PARTY_MISMATCH");
      const challenger = await voter();

      const result = await call(
        "~/app/api/admin/petition-outcomes/record/route",
        {
          committeeListId,
          termId: TERM_ID,
          seatNumber: 1,
          primaryDate: "2026-06-23",
          candidates: [
            { voterRecordId: challenger, outcome: "WON_PRIMARY", voteCount: 9 },
            {
              voterRecordId: incumbent.voterRecordId,
              outcome: "LOST_PRIMARY",
              voteCount: 3,
            },
          ],
        },
      );
      expect(result.status).toBe(200);
      expect(
        await prisma.eligibilityFlag.findUniqueOrThrow({
          where: { id: flag.id },
        }),
      ).toMatchObject({
        status: "RESOLVED_BY_RESCAN",
        details: { membershipStatus: "PETITIONED_LOST" },
      });
    });
  });

  describe("2. resubmitting", () => {
    it("clears the earlier cycle's meeting", async () => {
      const oldMeeting = await prisma.meetingRecord.create({
        data: { meetingDate: new Date("2026-03-05"), createdById: ADMIN_ID },
      });
      const m = await member({
        status: "REJECTED",
        rejectedAt: new Date("2026-03-05"),
        meetingRecordId: oldMeeting.id,
      });

      const result = await call("~/app/api/committee/requestAdd/route", {
        cityTown: TOWN,
        legDistrict: 1,
        electionDistrict: 1,
        addMemberId: m.voterRecordId,
        requestNotes: "second try",
      });
      expect(result.status).toBe(201);
      expect(await read(m.id)).toMatchObject({
        status: "SUBMITTED",
        meetingRecordId: null,
        rejectedAt: null,
      });
    });
  });

  describe("3. a petition outcome on a resigned or removed row", () => {
    it("clears the earlier cycle's exit, confirmation, meeting and letter for a winner", async () => {
      const m = await member({
        status: "RESIGNED",
        membershipType: "APPOINTED",
        activatedAt: new Date("2026-02-01"),
        confirmedAt: new Date("2026-03-01"),
        meetingRecordId,
        resignedAt: new Date("2026-10-01"),
        resignationDateReceived: new Date("2026-10-01"),
        resignationMethod: "EMAIL",
        removalNotes: "moved",
        resignationLetterKey: "resignation-letters/x/letter.pdf",
        resignationLetterContentType: "application/pdf",
        resignationLetterFileName: "letter.pdf",
      });

      const result = await call(
        "~/app/api/admin/petition-outcomes/record/route",
        {
          committeeListId,
          termId: TERM_ID,
          seatNumber: 1,
          primaryDate: "2026-06-23",
          candidates: [
            { voterRecordId: m.voterRecordId, outcome: "UNOPPOSED" },
          ],
        },
      );
      expect(result.status).toBe(200);

      const row = await read(m.id);
      expect(row).toMatchObject({
        status: "ACTIVE",
        seatNumber: 1,
        membershipType: "PETITIONED",
        confirmedAt: null,
        meetingRecordId: null,
        resignedAt: null,
        removedAt: null,
        resignationDateReceived: null,
        resignationMethod: null,
        removalReason: null,
        removalNotes: null,
        resignationLetterKey: null,
        resignationLetterContentType: null,
        resignationLetterFileName: null,
        petitionPrimaryDate: new Date("2026-06-23"),
      });
      expect(row.activatedAt).not.toBeNull();
    });

    it("clears a removed member's exit details when they lose", async () => {
      const m = await member({
        status: "REMOVED",
        membershipType: "APPOINTED",
        removedAt: new Date("2026-10-01"),
        removalReason: "PARTY_CHANGE",
        removalNotes: "changed party",
      });
      const winner = await voter();

      const result = await call(
        "~/app/api/admin/petition-outcomes/record/route",
        {
          committeeListId,
          termId: TERM_ID,
          seatNumber: 1,
          primaryDate: "2026-06-23",
          candidates: [
            { voterRecordId: winner, outcome: "WON_PRIMARY", voteCount: 9 },
            {
              voterRecordId: m.voterRecordId,
              outcome: "LOST_PRIMARY",
              voteCount: 3,
            },
          ],
        },
      );
      expect(result.status).toBe(200);
      expect(await read(m.id)).toMatchObject({
        status: "PETITIONED_LOST",
        removedAt: null,
        removalReason: null,
        removalNotes: null,
        petitionVoteCount: 3,
      });
    });
  });

  describe("4. an unknown voter in petition results", () => {
    it("is a 404 that names the voter, and records nothing", async () => {
      const known = await voter();
      const result = await call(
        "~/app/api/admin/petition-outcomes/record/route",
        {
          committeeListId,
          termId: TERM_ID,
          seatNumber: 1,
          primaryDate: "2026-06-23",
          candidates: [
            { voterRecordId: known, outcome: "WON_PRIMARY", voteCount: 9 },
            {
              voterRecordId: "PGWF-NOPE",
              outcome: "LOST_PRIMARY",
              voteCount: 3,
            },
          ],
        },
      );
      expect(result.status).toBe(404);
      expect(result.body.error).toContain("PGWF-NOPE");
      expect(await prisma.committeeMembership.count()).toBe(0);
      const seat = await prisma.seat.findFirstOrThrow({
        where: { committeeListId, seatNumber: 1 },
      });
      expect(seat.petitionOutcomeRecordedAt).toBeNull();
    });
  });
});
