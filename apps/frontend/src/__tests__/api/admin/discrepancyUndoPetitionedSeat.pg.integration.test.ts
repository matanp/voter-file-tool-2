/**
 * PostgreSQL-backed proof that undoing a discrepancy accept puts the seat's petitioned mark
 * back the way it was (committee-membership-review/03): an accept that marked the seat has
 * the mark cleared on undo; a seat that was already petitioned, or whose petition outcome
 * has been recorded since, stays petitioned.
 *
 * Needs a database built by `prisma migrate deploy`. Run with
 * `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import { calendarDateSchema } from "@voter-file-tool/shared-validators";
import type { NextRequest } from "next/server";
import type { POST as AcceptPost } from "~/app/api/admin/handleCommitteeDiscrepancy/route";
import type { POST as UndoPost } from "~/app/api/admin/handleCommitteeDiscrepancy/undo/route";

const ADMIN_ID = "pg-undo-admin";

jest.mock("~/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "pg-undo-admin", privilegeLevel: "Admin" },
  }),
}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-undo-term";
const VRCNUM = "PGUNDO1";

function jsonRequest(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest;
}

describePg("Undoing a discrepancy accept and the seat's petitioned mark (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let acceptPost: typeof AcceptPost;
  let undoPost: typeof UndoPost;
  let committeeListId: number;

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
    ({ POST: acceptPost } = await import(
      "~/app/api/admin/handleCommitteeDiscrepancy/route"
    ));
    ({ POST: undoPost } = await import(
      "~/app/api/admin/handleCommitteeDiscrepancy/undo/route"
    ));
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog", "CommitteeUploadDiscrepancy", "CommitteeMembership", "Seat", "CommitteeList", "CommitteeTerm", "CommitteeGovernanceConfig", "VoterRecord", "User" CASCADE`,
    );
    await prisma.user.create({
      data: { id: ADMIN_ID, email: "undo-admin@example.org", privilegeLevel: PrivilegeLevel.Admin },
    });
    await prisma.committeeGovernanceConfig.create({
      data: {
        id: "pg-undo-governance",
        requiredPartyCode: "DEM",
        maxSeatsPerLted: 2,
        requireAssemblyDistrictMatch: false,
      },
    });
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "Undo term",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
    committeeListId = (
      await prisma.committeeList.create({
        data: { cityTown: "PG UNDO TOWN", legDistrict: 1, electionDistrict: 1, termId: TERM_ID },
      })
    ).id;
    await prisma.seat.createMany({
      data: [1, 2].map((seatNumber) => ({ committeeListId, termId: TERM_ID, seatNumber })),
    });
    await prisma.voterRecord.create({
      data: {
        VRCNUM,
        firstName: "Pat",
        lastName: "Example",
        party: "DEM",
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: 1,
      },
    });
    await prisma.committeeUploadDiscrepancy.create({
      data: {
        VRCNUM,
        committeeId: committeeListId,
        discrepancy: {},
        incomingMembershipType: "PETITIONED",
      },
    });
  });

  const seat1 = () =>
    prisma.seat.findUniqueOrThrow({
      where: {
        committeeListId_termId_seatNumber: { committeeListId, termId: TERM_ID, seatNumber: 1 },
      },
    });

  async function accept() {
    const res = await acceptPost(jsonRequest({ VRCNUM, accept: true }));
    expect(res.status).toBe(200);
  }

  async function undo() {
    const res = await undoPost(jsonRequest({ VRCNUM }));
    expect(res.status).toBe(200);
  }

  const undoneMetadata = async () =>
    (
      await prisma.auditLog.findFirstOrThrow({
        where: { action: "DISCREPANCY_UNDONE" },
      })
    ).metadata as Record<string, unknown>;

  it("clears the mark the accept set, and records that in the undo's audit row", async () => {
    await accept();
    expect((await seat1()).isPetitioned).toBe(true);

    await undo();

    expect((await seat1()).isPetitioned).toBe(false);
    expect(await prisma.committeeMembership.count({ where: { status: "ACTIVE" } })).toBe(0);
    expect(await undoneMetadata()).toMatchObject({
      seatPetitioned: true,
      seatPetitionedCleared: true,
    });
  });

  it("leaves a seat that was petitioned before the accept petitioned", async () => {
    await prisma.seat.updateMany({
      where: { committeeListId, seatNumber: 1 },
      data: { isPetitioned: true },
    });

    await accept();
    await undo();

    expect((await seat1()).isPetitioned).toBe(true);
    expect(await undoneMetadata()).toMatchObject({
      seatPetitioned: false,
      seatPetitionedCleared: false,
    });
  });

  it("leaves the seat petitioned once its petition outcome has been recorded", async () => {
    await accept();
    await prisma.seat.updateMany({
      where: { committeeListId, seatNumber: 1 },
      data: { petitionOutcomeRecordedAt: new Date("2026-11-10") },
    });

    await undo();

    expect((await seat1()).isPetitioned).toBe(true);
    expect(await undoneMetadata()).toMatchObject({
      seatPetitioned: true,
      seatPetitionedCleared: false,
    });
  });

  it("refuses once the member has won a petition result recorded after the accept", async () => {
    await accept();
    const { previewPetitionResult, recordPetitionResult } = await import(
      "~/app/api/lib/petitionResultRecorder"
    );
    const data = {
      committeeListId,
      primaryDate: calendarDateSchema.parse("2026-06-23"),
      candidates: [{ voterRecordId: VRCNUM }],
    };
    const { previewToken } = await previewPetitionResult(data);
    await recordPetitionResult(
      { userId: ADMIN_ID, userRole: PrivilegeLevel.Admin },
      { ...data, previewToken },
    );

    const res = await undoPost(jsonRequest({ VRCNUM }));

    expect(res.status).toBe(409);
    expect(await prisma.committeeMembership.count({ where: { status: "ACTIVE" } })).toBe(1);
  });

  it("reads an older accept's mark from its MEMBER_ACTIVATED audit row", async () => {
    await accept();
    // An accept made before resolutionMetadata carried seatPetitioned.
    const discrepancy = await prisma.committeeUploadDiscrepancy.findUniqueOrThrow({
      where: { VRCNUM },
    });
    const { seatPetitioned: _dropped, ...legacyMetadata } =
      discrepancy.resolutionMetadata as Record<string, unknown>;
    expect(_dropped).toBe(true);
    await prisma.committeeUploadDiscrepancy.update({
      where: { VRCNUM },
      data: { resolutionMetadata: legacyMetadata as never },
    });

    await undo();

    expect((await seat1()).isPetitioned).toBe(false);
    expect(await undoneMetadata()).toMatchObject({ seatPetitionedCleared: true });
  });

  it("leaves an older accept's already-petitioned seat petitioned", async () => {
    await prisma.seat.updateMany({
      where: { committeeListId, seatNumber: 1 },
      data: { isPetitioned: true },
    });
    await accept();
    const discrepancy = await prisma.committeeUploadDiscrepancy.findUniqueOrThrow({
      where: { VRCNUM },
    });
    const { seatPetitioned: _dropped, ...legacyMetadata } =
      discrepancy.resolutionMetadata as Record<string, unknown>;
    expect(_dropped).toBe(false);
    await prisma.committeeUploadDiscrepancy.update({
      where: { VRCNUM },
      data: { resolutionMetadata: legacyMetadata as never },
    });

    await undo();

    expect((await seat1()).isPetitioned).toBe(true);
    expect(await undoneMetadata()).toMatchObject({ seatPetitionedCleared: false });
  });
});
