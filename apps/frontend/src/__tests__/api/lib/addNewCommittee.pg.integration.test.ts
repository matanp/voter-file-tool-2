/**
 * PostgreSQL-backed proof that a direct add to a committee that doesn't exist yet
 * (committee-membership-review/04) tells the truth: two adds at once both seat their
 * member, and a refused add leaves no empty committee behind. Eligibility is NOT mocked.
 *
 * Needs a database built by `prisma migrate deploy`. Run with
 * `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import type { NextRequest } from "next/server";
import type { POST as AddPost } from "~/app/api/committee/add/route";

const ADMIN_ID = "pg-add-admin";

jest.mock("~/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "pg-add-admin", privilegeLevel: "Admin" },
  }),
}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-add-term";
const NEW_TOWN = "PG ADD NEW TOWN";

function jsonRequest(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest;
}

describePg("Adding a member to a committee that doesn't exist yet (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let addPost: typeof AddPost;
  let voterCount = 0;

  async function createVoter(party = "DEM"): Promise<string> {
    voterCount += 1;
    const VRCNUM = `PGADD${voterCount}`;
    await prisma.voterRecord.create({
      data: {
        VRCNUM,
        firstName: "Test",
        lastName: `Voter${voterCount}`,
        party,
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: 1,
      },
    });
    return VRCNUM;
  }

  async function add(memberId: string, electionDistrict: number) {
    const response = await addPost(
      jsonRequest({
        cityTown: NEW_TOWN,
        legDistrict: 1,
        electionDistrict,
        memberId,
        membershipType: "APPOINTED",
      }),
    );
    return {
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
    };
  }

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
      data: { id: ADMIN_ID, email: "add-admin@example.org", privilegeLevel: PrivilegeLevel.Admin },
    });
    await prisma.committeeGovernanceConfig.create({
      data: {
        id: "pg-add-governance",
        requiredPartyCode: "DEM",
        maxSeatsPerLted: 2,
        requireAssemblyDistrictMatch: false,
      },
    });
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "PG add term",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
  });

  it("seats both members when two adds create the same committee at once", async () => {
    const failures: unknown[] = [];
    for (let electionDistrict = 1; electionDistrict <= 10; electionDistrict++) {
      const voters = [await createVoter(), await createVoter()];
      const responses = await Promise.all(
        voters.map((memberId) => add(memberId, electionDistrict)),
      );
      const seated = await prisma.committeeMembership.count({
        where: { voterRecordId: { in: voters }, status: "ACTIVE" },
      });
      // Each Admin is told the truth: success means the member is seated.
      const toldAdded = responses.filter((r) => r.body.success === true).length;
      if (seated !== 2 || toldAdded !== seated) {
        failures.push({ electionDistrict, seated, responses });
      }
    }

    expect(failures).toEqual([]);
    expect(
      await prisma.committeeList.count({ where: { cityTown: NEW_TOWN } }),
    ).toBe(10);
  }, 60000);

  it("creates no committee when the add is refused", async () => {
    const republican = await createVoter("REP");

    const result = await add(republican, 99);

    expect(result.status).toBe(422);
    expect(result.body).toMatchObject({
      success: false,
      error: "INELIGIBLE",
      reasons: ["PARTY_MISMATCH"],
    });
    expect(
      await prisma.committeeList.count({ where: { cityTown: NEW_TOWN } }),
    ).toBe(0);
    expect(await prisma.seat.count()).toBe(0);
  });

  it("creates no committee when the member isn't in the voter file", async () => {
    const result = await add("PGADD-NOBODY", 98);

    expect(result.status).toBe(422);
    expect(
      await prisma.committeeList.count({ where: { cityTown: NEW_TOWN } }),
    ).toBe(0);
  });

  it("creates the committee and seats the member on an allowed add", async () => {
    const voter = await createVoter();

    const result = await add(voter, 7);

    expect(result).toMatchObject({
      status: 200,
      body: { success: true, message: "Member added to committee" },
    });
    const committee = await prisma.committeeList.findFirstOrThrow({
      where: { cityTown: NEW_TOWN, electionDistrict: 7, termId: TERM_ID },
      include: { memberships: true },
    });
    expect(committee.memberships).toEqual([
      expect.objectContaining({ voterRecordId: voter, status: "ACTIVE", seatNumber: 1 }),
    ]);
  });
});
