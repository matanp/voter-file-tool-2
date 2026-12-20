/**
 * PostgreSQL-backed proof that a replacement goes through on a full committee
 * (leader-feedback-2026-12-07/01), with eligibility NOT mocked: preflight,
 * submit and accept all run the real capacity rule against 4/4. Also the
 * double accept, where the second accept waits on the committee lock.
 *
 * Needs a database built by `prisma migrate deploy`. Run with
 * `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import type { NextRequest } from "next/server";
import type * as MembershipExit from "~/app/api/lib/membershipExit";
import type * as Confirmation from "~/app/api/lib/membershipConfirmation";
import type { GET as EligibilityGet } from "~/app/api/committee/eligibility/route";
import type { POST as RequestAddPost } from "~/app/api/committee/requestAdd/route";
import type { POST as HandleRequestPost } from "~/app/api/committee/handleRequest/route";

const ADMIN_ID = "pg-rc-admin";

jest.mock("~/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "pg-rc-admin", privilegeLevel: "Admin" },
  }),
}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-rc-term";
const LTED = { cityTown: "PG RC TOWN", legDistrict: 1, electionDistrict: 1 };
const SEATED = ["PGRC1", "PGRC2", "PGRC3", "PGRC4"];
const OUTGOING = "PGRC2";
const CANDIDATE = "PGRC5";

/** A request whose only body is JSON (the routes read nothing else). */
function jsonRequest(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest;
}

describePg("Replacing a member on a full committee (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let confirmation: typeof Confirmation;
  let exits: typeof MembershipExit;
  let eligibilityGet: typeof EligibilityGet;
  let requestAddPost: typeof RequestAddPost;
  let handleRequestPost: typeof HandleRequestPost;
  let committeeListId: number;
  let meetingRecordId: string;

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
    confirmation = await import("~/app/api/lib/membershipConfirmation");
    exits = await import("~/app/api/lib/membershipExit");
    ({ GET: eligibilityGet } = await import("~/app/api/committee/eligibility/route"));
    ({ POST: requestAddPost } = await import("~/app/api/committee/requestAdd/route"));
    ({ POST: handleRequestPost } = await import(
      "~/app/api/committee/handleRequest/route"
    ));
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog", "CommitteeMembership", "MeetingRecord", "Seat", "CommitteeList", "CommitteeTerm", "CommitteeGovernanceConfig", "LtedDistrictCrosswalk", "VoterRecord", "User" CASCADE`,
    );
    await prisma.user.create({
      data: { id: ADMIN_ID, email: "rc-admin@example.org", privilegeLevel: PrivilegeLevel.Admin },
    });
    await prisma.committeeGovernanceConfig.create({
      data: {
        id: "pg-rc-governance",
        requiredPartyCode: "DEM",
        maxSeatsPerLted: 4,
        requireAssemblyDistrictMatch: true,
        nonOverridableIneligibilityReasons: ["CAPACITY"],
      },
    });
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "PG replacement capacity term",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
    await prisma.ltedDistrictCrosswalk.create({
      data: { ...LTED, stateAssemblyDistrict: "134" },
    });
    committeeListId = (
      await prisma.committeeList.create({ data: { ...LTED, termId: TERM_ID } })
    ).id;
    await prisma.seat.createMany({
      data: [1, 2, 3, 4].map((seatNumber) => ({ committeeListId, termId: TERM_ID, seatNumber })),
    });
    await prisma.voterRecord.createMany({
      data: [...SEATED, CANDIDATE].map((VRCNUM) => ({
        VRCNUM,
        party: "DEM",
        stateAssmblyDistrict: "134",
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: 1,
      })),
    });
    await prisma.committeeMembership.createMany({
      data: SEATED.map((voterRecordId, i) => ({
        voterRecordId,
        committeeListId,
        termId: TERM_ID,
        status: "ACTIVE" as const,
        membershipType: "APPOINTED" as const,
        seatNumber: i + 1,
      })),
    });
    meetingRecordId = (
      await prisma.meetingRecord.create({
        data: { meetingDate: new Date("2026-12-05"), createdById: ADMIN_ID },
      })
    ).id;
  });

  const preflight = async (removeMemberId?: string) => {
    const params = new URLSearchParams({
      voterRecordId: CANDIDATE,
      committeeListId: String(committeeListId),
      ...(removeMemberId ? { removeMemberId } : {}),
    });
    const response = (await eligibilityGet({
      url: `http://localhost/api/committee/eligibility?${params.toString()}`,
    } as unknown as NextRequest)) as Response;
    return (await response.json()) as {
      hardStops: string[];
      snapshot: { committee: { activeMemberCount: number } };
    };
  };

  const submit = async (replacement: boolean) =>
    (await requestAddPost(
      jsonRequest({
        ...LTED,
        addMemberId: CANDIDATE,
        ...(replacement
          ? {
              removeMemberId: OUTGOING,
              exitReport: { kind: "REMOVAL", removalReason: "DECEASED" },
            }
          : {}),
      }),
    )) as Response;

  const row = (voterRecordId: string) =>
    prisma.committeeMembership.findUniqueOrThrow({
      where: {
        voterRecordId_committeeListId_termId: {
          voterRecordId,
          committeeListId,
          termId: TERM_ID,
        },
      },
    });

  const activeVoters = async () =>
    (
      await prisma.committeeMembership.findMany({
        where: { committeeListId, status: "ACTIVE" },
        orderBy: { voterRecordId: "asc" },
      })
    ).map((m) => m.voterRecordId);

  it("preflights, submits and accepts a replacement at 4/4, and stays at 4/4", async () => {
    expect(await preflight(OUTGOING)).toMatchObject({
      hardStops: [],
      snapshot: { committee: { activeMemberCount: 4 } },
    });

    expect((await submit(true)).status).toBe(201);
    const candidate = await row(CANDIDATE);
    expect(candidate.status).toBe("SUBMITTED");
    expect(await activeVoters()).toEqual(SEATED);

    const accepted = (await handleRequestPost(
      jsonRequest({
        membershipId: candidate.id,
        acceptOrReject: "accept",
        meetingRecordId,
      }),
    )) as Response;

    expect(await accepted.json()).toEqual({ message: "Request accepted" });
    expect(await row(CANDIDATE)).toMatchObject({ status: "ACTIVE", seatNumber: 2 });
    expect(await row(OUTGOING)).toMatchObject({
      status: "REMOVED",
      removalReason: "DECEASED",
      seatNumber: null,
    });
    expect(await activeVoters()).toEqual(["PGRC1", "PGRC3", "PGRC4", CANDIDATE]);
  });

  it("still refuses a plain add at 4/4", async () => {
    expect((await preflight()).hardStops).toEqual(["CAPACITY"]);

    const response = await submit(false);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ reasons: ["CAPACITY"] });
  });

  it("a second accept that waited on the lock leaves the seated candidate ACTIVE", async () => {
    expect((await submit(true)).status).toBe(201);
    const { id: membershipId } = await row(CANDIDATE);
    const params = {
      membershipId,
      replacing: (await row(OUTGOING)).id,
      meetingRecordId,
      actor: { userId: ADMIN_ID, userRole: PrivilegeLevel.Admin },
      maxSeats: 4,
      membershipType: "APPOINTED" as const,
    };

    let second: Promise<Confirmation.ConfirmSubmittedMembershipResult> | undefined;
    const first = await prisma.$transaction(
      async (tx) => {
        const result = await confirmation.confirmSubmittedMembership(tx, params);
        // Starts while the first accept is uncommitted: it reads SUBMITTED,
        // then waits on the committee lock this transaction holds.
        second = prisma.$transaction((other) =>
          confirmation.confirmSubmittedMembership(other, params),
        );
        await waitForLockWaiter();
        return result;
      },
      { timeout: 15_000 },
    );

    expect(first).toEqual({ kind: "accepted" });
    expect(await second).toEqual({ kind: "notSubmitted" });
    expect(await row(CANDIDATE)).toMatchObject({ status: "ACTIVE", seatNumber: 2 });
    expect(await activeVoters()).toHaveLength(4);
  });

  it("an accept whose exit report is rejected after its eligibility check leaves the candidate pending", async () => {
    expect((await submit(true)).status).toBe(201);
    const { id: membershipId } = await row(CANDIDATE);

    let accept: Promise<Response> | undefined;
    await prisma.$transaction(
      async (tx) => {
        // Holds the committee, so the accept passes eligibility and then waits.
        await tx.$queryRaw`SELECT id FROM "CommitteeList" WHERE id = ${committeeListId} FOR UPDATE`;
        accept = handleRequestPost(
          jsonRequest({ membershipId, acceptOrReject: "accept", meetingRecordId }),
        ) as Promise<Response>;
        await waitForLockWaiter();
        await tx.committeeMembership.update({
          where: { replacementMembershipId: membershipId },
          data: { ...exits.CLEARED_EXIT_REPORT_FIELDS, ...exits.CLEARED_EXIT_FIELDS },
        });
      },
      { timeout: 15_000 },
    );

    expect((await accept)?.status).toBe(409);
    expect((await row(CANDIDATE)).status).toBe("SUBMITTED");
    expect(await activeVoters()).toEqual(SEATED);
  });

  /** Until another backend of this database is waiting on a lock. */
  async function waitForLockWaiter(): Promise<void> {
    for (let i = 0; i < 100; i += 1) {
      const [{ waiting }] = await prisma.$queryRaw<[{ waiting: bigint }]>`
        SELECT COUNT(*) AS waiting
        FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
      `;
      if (waiting > 0n) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("The second accept never waited on the lock");
  }
});
