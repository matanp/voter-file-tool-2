/**
 * PostgreSQL-backed proof of what a direct add keeps from the row it reuses: nothing from a
 * former member, and the details a Leader resubmits while the add is running. Also that it
 * doesn't wait for a member who is already ACTIVE.
 *
 * Needs a database built by `prisma migrate deploy`. Run with
 * `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import type { POST as AddPost } from "~/app/api/committee/add/route";
import { createMockRequest } from "../../utils/testUtils";

jest.mock("~/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "pg-readd-admin", privilegeLevel: "Admin" },
  }),
}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-readd-term";
const VOTER_ID = "PGREADD1";
const COMMITTEE = { cityTown: "PG READD TOWN", legDistrict: 1, electionDistrict: 1 };

describePg("Direct add of someone who already has a row (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let addPost: typeof AddPost;
  let membershipId: string;

  const add = () =>
    addPost(
      createMockRequest({
        ...COMMITTEE,
        memberId: VOTER_ID,
        membershipType: "APPOINTED",
      }),
    );
  const readRow = () =>
    prisma.committeeMembership.findUniqueOrThrow({ where: { id: membershipId } });

  /** Resolves once another connection to this database is waiting for a lock. */
  const untilBlocked = async () => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const [row] = await prisma.$queryRaw<{ waiting: bigint }[]>`
        SELECT count(*) AS waiting
        FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
      `;
      if (row && row.waiting > 0n) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error("The direct add never waited for the resubmission");
  };

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
    ({ POST: addPost } = await import("~/app/api/committee/add/route"));
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog", "CommitteeMembership", "MeetingRecord", "Seat", "CommitteeList", "CommitteeTerm", "CommitteeGovernanceConfig", "LtedDistrictCrosswalk", "VoterRecord", "User" CASCADE`,
    );
    await prisma.user.create({
      data: {
        id: "pg-readd-admin",
        email: "readd-admin@example.org",
        privilegeLevel: PrivilegeLevel.Admin,
      },
    });
    await prisma.committeeGovernanceConfig.create({
      data: {
        id: "pg-readd-governance",
        requiredPartyCode: "DEM",
        maxSeatsPerLted: 2,
        requireAssemblyDistrictMatch: false,
      },
    });
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "PG re-add term",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
    await prisma.voterRecord.create({
      data: {
        VRCNUM: VOTER_ID,
        firstName: "Test",
        lastName: "Voter",
        party: "DEM",
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: 1,
      },
    });
    const committee = await prisma.committeeList.create({
      data: { ...COMMITTEE, termId: TERM_ID },
    });
    const row = await prisma.committeeMembership.create({
      data: {
        voterRecordId: VOTER_ID,
        committeeListId: committee.id,
        termId: TERM_ID,
        status: "REJECTED",
        submissionMetadata: { requestNotes: "Old note", email: "old@example.com" },
      },
    });
    membershipId = row.id;
  });

  it("clears a former member's old details", async () => {
    expect((await add()).status).toBe(200);

    expect(await readRow()).toMatchObject({
      status: "ACTIVE",
      submissionMetadata: null,
    });
  });

  it("keeps what a Leader resubmits while the add is running", async () => {
    const resubmitted = { requestNotes: "New note", email: "new@example.com" };
    let adding: ReturnType<typeof add> | undefined;
    await prisma.$transaction(
      async (tx) => {
        await tx.committeeMembership.update({
          where: { id: membershipId },
          data: { status: "SUBMITTED", submissionMetadata: resubmitted },
        });
        adding = add();
        await untilBlocked();
      },
      { timeout: 15000 },
    );

    expect((await adding)?.status).toBe(200);
    expect(await readRow()).toMatchObject({
      status: "ACTIVE",
      submissionMetadata: resubmitted,
    });
  }, 30000);

  it("answers without waiting when the member is already ACTIVE", async () => {
    await prisma.committeeMembership.update({
      where: { id: membershipId },
      data: { status: "ACTIVE", seatNumber: 1 },
    });

    // The transaction ends only after the add answers, so an add that waits for the row times out.
    const response = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT id FROM "CommitteeMembership" WHERE id = ${membershipId} FOR UPDATE
        `;
        return add();
      },
      { timeout: 5000 },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ idempotent: true });
  }, 30000);
});
