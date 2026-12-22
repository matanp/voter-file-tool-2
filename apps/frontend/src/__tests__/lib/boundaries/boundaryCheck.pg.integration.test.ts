/**
 * Setting a term's boundary file against real PostgreSQL: the field and its audit row are written
 * together or not at all.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`. Skips when there is no local test
 * database URL (see jest.pg.env.cjs).
 */
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import type { AddressPoints } from "~/lib/boundaries/addressPoints";
import type * as Check from "~/lib/boundaries/boundaryCheck";
import { parseBoundaryFile } from "~/lib/boundaries/boundaryFile";
import small from "~/__tests__/fixtures/boundaries/small.json";

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-boundary-term";
const ACTOR = { userId: "pg-admin", userRole: PrivilegeLevel.Admin };
const FILE_NAME = "small.json";

const eds = Object.entries(small.eds).map(([code, { town, c }]) => ({
  code: Number(code),
  town,
  x: small.origin[0]! + c[0]!,
  y: small.origin[1]! - c[1]!,
}));
const addressPoints: AddressPoints = {
  crs: "EPSG:26918",
  points: eds.map(({ code, x, y }) => [code, "Test Street", "14600", x, y]),
};
const input = {
  termId: TERM_ID,
  file: parseBoundaryFile(small),
  addressPoints,
};

describePg("Boundary check (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let boundaryCheck: typeof Check;

  beforeAll(async () => {
    boundaryCheck = await import("~/lib/boundaries/boundaryCheck");
    prisma = (await import("~/lib/prisma")).default;
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog", "CommitteeList", "CommitteeTerm", "VoterRecord", "User" CASCADE`,
    );
    await prisma.user.create({
      data: {
        id: ACTOR.userId,
        email: "pg-admin@internal",
        privilegeLevel: ACTOR.userRole,
      },
    });
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: TERM_ID,
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
    const district = (code: number) => ({
      legDistrict: Math.floor(code / 1000),
      electionDistrict: code % 1000,
    });
    await prisma.committeeList.createMany({
      data: eds.map(({ code, town }) => ({
        cityTown: town,
        termId: TERM_ID,
        ...district(code),
      })),
    });
    // Another term's committees must not count.
    await prisma.committeeTerm.create({
      data: {
        id: "pg-other-term",
        label: "pg-other-term",
        startDate: new Date("2024-01-01"),
        endDate: new Date("2025-12-31"),
        committeeLists: {
          create: { cityTown: "GREECE", legDistrict: 50, electionDistrict: 4 },
        },
      },
    });
    await prisma.voterRecord.createMany({
      data: eds.flatMap(({ code }) =>
        [1, 2].map((n) => ({
          VRCNUM: `PGBC${code}-${n}`,
          latestRecordEntryYear: 2026,
          latestRecordEntryNumber: 1,
          houseNum: code,
          street: "TEST ST",
          zipCode: "14600",
          L_T: String(district(code).legDistrict),
          electionDistrict: district(code).electionDistrict,
        })),
      ),
    });
  });

  const apply = (actor = ACTOR) =>
    boundaryCheck.applyBoundaryFile(prisma, {
      ...input,
      fileName: FILE_NAME,
      actor,
    });
  const saved = async () => ({
    boundaryFile: (
      await prisma.committeeTerm.findUniqueOrThrow({ where: { id: TERM_ID } })
    ).boundaryFile,
    audits: await prisma.auditLog.count(),
  });

  it("writes nothing when only checking", async () => {
    const check = await boundaryCheck.checkBoundaryFile(prisma, input);
    expect(check.problems).toEqual([]);
    expect(check.voters).toMatchObject({ voters: 12, placed: 12, inside: 12 });
    expect(await saved()).toEqual({ boundaryFile: null, audits: 0 });
  });

  it("sets the file and records who did it, once", async () => {
    expect((await apply()).changed).toBe(true);
    expect(await saved()).toEqual({ boundaryFile: FILE_NAME, audits: 1 });
    expect(await prisma.auditLog.findFirst()).toMatchObject({
      userId: ACTOR.userId,
      userRole: ACTOR.userRole,
      action: "TERM_UPDATED",
      entityType: "CommitteeTerm",
      entityId: TERM_ID,
      beforeValue: { label: TERM_ID, boundaryFile: null },
      afterValue: { label: TERM_ID, boundaryFile: FILE_NAME },
      metadata: {
        source: "boundary_check",
        voters: 12,
        placed: 12,
        inside: 12,
      },
    });

    expect((await apply()).changed).toBe(false);
    expect(await saved()).toEqual({ boundaryFile: FILE_NAME, audits: 1 });
  });

  it("changes nothing when the check fails", async () => {
    await prisma.voterRecord.updateMany({
      where: { VRCNUM: "PGBC1001-1" },
      data: { electionDistrict: 2 },
    });
    const { check, changed } = await apply();
    expect(changed).toBe(false);
    expect(check.problems).toHaveLength(1);
    expect(await saved()).toEqual({ boundaryFile: null, audits: 0 });
  });

  it("waits for a committee being added, then refuses", async () => {
    let applying: ReturnType<typeof apply> | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.committeeList.create({
        data: {
          cityTown: "GREECE",
          legDistrict: 50,
          electionDistrict: 4,
          termId: TERM_ID,
        },
      });
      applying = apply();
      applying.catch(() => undefined);
      // The new committee isn't visible to the first comparison. Hold it until the lock is awaited.
      for (let tries = 0; ; tries++) {
        const [row] = await prisma.$queryRaw<[{ waiting: number }]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        if (row.waiting > 0) break;
        if (tries === 100) throw new Error("Never waited for the term's lock");
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    });
    await expect(applying).rejects.toThrow("The term changed during the check");
    expect(await saved()).toEqual({ boundaryFile: null, audits: 0 });
  });

  it("leaves the field alone when the audit row can't be written", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation();
    await expect(apply({ ...ACTOR, userId: "nobody" })).rejects.toThrow();
    consoleError.mockRestore();
    expect(await saved()).toEqual({ boundaryFile: null, audits: 0 });
  });
});
