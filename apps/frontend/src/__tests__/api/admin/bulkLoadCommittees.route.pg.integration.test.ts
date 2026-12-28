/**
 * PostgreSQL-backed run of the roster import route on an invented Board of
 * Elections file: what each row saves, removes, flags or skips, and what a
 * second import of the same file changes.
 *
 * Needs a database built by `prisma migrate deploy`. Run with
 * `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import type { BulkLoadCommitteesResponse } from "@voter-file-tool/shared-validators";
import type { NextRequest } from "next/server";
import type { POST as BulkLoadPost } from "~/app/api/admin/bulkLoadCommittees/route";

const ADMIN_ID = "pg-roster-admin";

jest.mock("~/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "pg-roster-admin", privilegeLevel: "Admin" },
  }),
}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-roster-term";
const FILE_NAME = "roster.txt";

/** Voter ids, named by what the import should do with them. */
const VOTER = {
  stays: "900000001",
  stale: "900000002",
  mover: "900000003",
  added: "900000004",
  mismatchA: "900000005",
  mismatchB: "900000006",
  notInVoterFile: "900000007",
  listedTwice: "900000008",
  activeElsewhere: "900000009",
  slashInParty: "900000010",
} as const;

const OFFICE_A = "PG TOWN A/001/001-CC-Democratic";
const OFFICE_B = "PG TOWN B/002/003-CC-Democratic";

function rosterLine(vrcnum: string, officeName: string, name = "PAT SAMPLE") {
  const fields = new Array<string>(52).fill("");
  fields[0] = vrcnum;
  fields[1] = name;
  fields[2] = "10 Oak St";
  fields[4] = "Testville";
  fields[5] = "NY";
  fields[6] = "14604";
  fields[24] = "ELECTED";
  fields[25] = officeName;
  return fields.join("\t");
}

const ROSTER = [
  new Array<string>(52).fill("header").join("\t"),
  rosterLine(VOTER.stays, OFFICE_A),
  rosterLine(VOTER.added, OFFICE_A),
  rosterLine(VOTER.mismatchA, OFFICE_A, "SOMEONE ELSE"),
  rosterLine(VOTER.mismatchB, OFFICE_A, "ANOTHER PERSON"),
  rosterLine(VOTER.notInVoterFile, OFFICE_A),
  rosterLine(VOTER.listedTwice, OFFICE_A),
  rosterLine(VOTER.activeElsewhere, OFFICE_A),
  rosterLine(VOTER.mover, OFFICE_B),
  rosterLine(VOTER.listedTwice, OFFICE_B),
  rosterLine(VOTER.slashInParty, `${OFFICE_B}/Working Families`),
].join("\r\n");

describePg("POST /api/admin/bulkLoadCommittees (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let bulkLoadPost: typeof BulkLoadPost;
  let workingDirectory: string;
  let committeeA: number;
  let committeeB: number;
  let committeeC: number;

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
    ({ POST: bulkLoadPost } = await import(
      "~/app/api/admin/bulkLoadCommittees/route"
    ));
    workingDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "roster-import-"));
    fs.mkdirSync(path.join(workingDirectory, "data"));
    fs.writeFileSync(path.join(workingDirectory, "data", FILE_NAME), ROSTER);
  });

  afterAll(async () => {
    if (workingDirectory) fs.rmSync(workingDirectory, { recursive: true });
    if (prisma) await prisma.$disconnect();
  });

  const createCommittee = async (
    cityTown: string,
    legDistrict: number,
    electionDistrict: number,
  ) =>
    (
      await prisma.committeeList.create({
        data: { cityTown, legDistrict, electionDistrict, termId: TERM_ID },
      })
    ).id;

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog", "CommitteeMembership", "Seat", "CommitteeUploadDiscrepancy", "CommitteeList", "CommitteeTerm", "CommitteeGovernanceConfig", "VoterRecord", "User" CASCADE`,
    );
    await prisma.user.create({
      data: {
        id: ADMIN_ID,
        email: "roster-admin@example.org",
        privilegeLevel: PrivilegeLevel.Admin,
      },
    });
    await prisma.committeeGovernanceConfig.create({
      data: {
        id: "pg-roster-governance",
        requiredPartyCode: "DEM",
        maxSeatsPerLted: 8,
        requireAssemblyDistrictMatch: false,
        nonOverridableIneligibilityReasons: [],
      },
    });
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "PG roster term",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
    committeeA = await createCommittee("PG TOWN A", 1, 1);
    committeeB = await createCommittee("PG TOWN B", 2, 3);
    committeeC = await createCommittee("PG TOWN C", 3, 1);

    await prisma.voterRecord.createMany({
      data: Object.values(VOTER)
        .filter((VRCNUM) => VRCNUM !== VOTER.notInVoterFile)
        .map((VRCNUM) => ({
          VRCNUM,
          firstName: "PAT",
          lastName: "SAMPLE",
          houseNum: 10,
          street: "Oak St",
          city: "Testville",
          state: "NY",
          zipCode: "14604",
          latestRecordEntryYear: 2026,
          latestRecordEntryNumber: 1,
        })),
    });
    await prisma.committeeMembership.createMany({
      data: [
        { voterRecordId: VOTER.stays, committeeListId: committeeA, seatNumber: 1 },
        { voterRecordId: VOTER.stale, committeeListId: committeeA, seatNumber: 2 },
        { voterRecordId: VOTER.mover, committeeListId: committeeA, seatNumber: 3 },
        {
          voterRecordId: VOTER.activeElsewhere,
          committeeListId: committeeC,
          seatNumber: 1,
        },
      ].map((membership) => ({
        ...membership,
        id: `m-${membership.voterRecordId}`,
        termId: TERM_ID,
        status: "ACTIVE" as const,
        membershipType: "APPOINTED" as const,
      })),
    });
    // Both were resolved after an earlier import; the file flags them again.
    await prisma.committeeUploadDiscrepancy.createMany({
      data: [VOTER.mismatchB, VOTER.mismatchA].map((VRCNUM) => ({
        id: `d-${VRCNUM}`,
        VRCNUM,
        committeeId: committeeC,
        discrepancy: {},
        resolvedAt: new Date("2026-06-01"),
        resolvedBy: ADMIN_ID,
        resolution: "REJECTED" as const,
      })),
    });
  });

  const importRoster = async (dryRun: boolean) => {
    const cwd = jest.spyOn(process, "cwd").mockReturnValue(workingDirectory);
    try {
      const response = (await bulkLoadPost({
        json: async () => ({
          format: "boe-elected-list",
          fileName: FILE_NAME,
          dryRun,
        }),
      } as unknown as NextRequest)) as Response;
      expect(response.status).toBe(200);
      return (await response.json()) as BulkLoadCommitteesResponse;
    } finally {
      cwd.mockRestore();
    }
  };

  const memberships = () =>
    prisma.committeeMembership.findMany({
      select: {
        voterRecordId: true,
        committeeListId: true,
        status: true,
        membershipType: true,
      },
      orderBy: [{ voterRecordId: "asc" }, { committeeListId: "asc" }],
    });

  const discrepancies = () =>
    prisma.committeeUploadDiscrepancy.findMany({
      orderBy: { VRCNUM: "asc" },
    });

  it("saves, removes, flags or skips each row", async () => {
    const body = await importRoster(false);

    expect(await memberships()).toEqual([
      {
        voterRecordId: VOTER.stays,
        committeeListId: committeeA,
        status: "ACTIVE",
        membershipType: "APPOINTED",
      },
      {
        voterRecordId: VOTER.stale,
        committeeListId: committeeA,
        status: "REMOVED",
        membershipType: "APPOINTED",
      },
      {
        voterRecordId: VOTER.mover,
        committeeListId: committeeA,
        status: "REMOVED",
        membershipType: "APPOINTED",
      },
      {
        voterRecordId: VOTER.mover,
        committeeListId: committeeB,
        status: "ACTIVE",
        membershipType: "PETITIONED",
      },
      {
        voterRecordId: VOTER.added,
        committeeListId: committeeA,
        status: "ACTIVE",
        membershipType: "PETITIONED",
      },
      {
        voterRecordId: VOTER.activeElsewhere,
        committeeListId: committeeC,
        status: "ACTIVE",
        membershipType: "APPOINTED",
      },
    ]);

    const removals = await prisma.auditLog.findMany({
      where: { action: "MEMBER_REMOVED" },
      select: { entityId: true, metadata: true },
      orderBy: { entityId: "asc" },
    });
    expect(removals).toEqual(
      [VOTER.stale, VOTER.mover].map((voterRecordId) => ({
        entityId: `m-${voterRecordId}`,
        metadata: {
          source: "bulk_import_sync",
          reason: "not_in_import_file",
          committeeId: committeeA,
          subject: {
            memberName: "PAT SAMPLE",
            voterRecordId,
            committeeListId: committeeA,
            termId: TERM_ID,
            termLabel: "PG roster term",
            cityTown: "PG TOWN A",
            legDistrict: 1,
            electionDistrict: 1,
            seatNumber: null,
          },
        },
      })),
    );

    const flagged = await discrepancies();
    expect(
      flagged.map((row) => ({
        VRCNUM: row.VRCNUM,
        committeeId: row.committeeId,
        incomingMembershipType: row.incomingMembershipType,
        resolvedAt: row.resolvedAt,
        reasons: Object.keys(row.discrepancy as object),
      })),
    ).toEqual(
      [
        [VOTER.mismatchA, "name"],
        [VOTER.mismatchB, "name"],
        [VOTER.notInVoterFile, "VRCNUM"],
        [VOTER.listedTwice, "committeeAssignmentConflict"],
        [VOTER.activeElsewhere, "alreadyActiveInAnotherCommittee"],
      ].map(([VRCNUM, reason]) => ({
        VRCNUM,
        committeeId: committeeA,
        incomingMembershipType: "PETITIONED",
        resolvedAt: null,
        reasons: [reason],
      })),
    );
    expect(flagged[0]).toMatchObject({
      id: `d-${VOTER.mismatchA}`,
      discrepancy: { name: { incoming: "SOMEONE ELSE" } },
    });
    expect(flagged[1]).toMatchObject({
      id: `d-${VOTER.mismatchB}`,
      discrepancy: { name: { incoming: "ANOTHER PERSON" } },
    });
    expect(flagged[3]?.discrepancy).toEqual({
      committeeAssignmentConflict: {
        incoming: "PG TOWN A-1-1 | PG TOWN B-2-3",
        existing: "Voter appears in multiple committees in the same bulk import",
      },
    });

    expect(
      body.recordsWithDiscrepancies.map((record) => record.VRCNUM).sort(),
    ).toEqual([
      VOTER.mismatchA,
      VOTER.mismatchB,
      VOTER.listedTwice,
      VOTER.activeElsewhere,
    ]);
    expect(body.rejectedRows).toEqual([
      {
        sourceRow: 11,
        reason: `Missing or invalid committee identity: office name "${OFFICE_B}/Working Families"`,
      },
    ]);
  });

  it("audits a mover's removal under the committee they left when the destination runs first", async () => {
    fs.writeFileSync(
      path.join(workingDirectory, "data", FILE_NAME),
      [
        ROSTER.split("\r\n")[0],
        rosterLine(VOTER.mover, OFFICE_B),
        rosterLine(VOTER.stays, OFFICE_A),
      ].join("\r\n"),
    );
    try {
      await importRoster(false);
    } finally {
      fs.writeFileSync(path.join(workingDirectory, "data", FILE_NAME), ROSTER);
    }

    const removal = await prisma.auditLog.findFirstOrThrow({
      where: { action: "MEMBER_REMOVED", entityId: `m-${VOTER.mover}` },
      select: { metadata: true },
    });
    expect(removal.metadata).toMatchObject({
      committeeId: committeeA,
      subject: {
        committeeListId: committeeA,
        cityTown: "PG TOWN A",
        legDistrict: 1,
        electionDistrict: 1,
      },
    });
  });

  it("changes no membership and audits nothing when the same file arrives again", async () => {
    await importRoster(false);
    const membershipsAfterFirst = await prisma.committeeMembership.findMany({
      orderBy: { id: "asc" },
    });
    const auditedAfterFirst = await prisma.auditLog.count();
    const flaggedAfterFirst = (await discrepancies()).map(
      ({ id: _id, ...row }) => row,
    );

    const body = await importRoster(false);

    expect(body.applied?.counts).toMatchObject({ activations: 0, removals: 0 });
    expect(
      await prisma.committeeMembership.findMany({ orderBy: { id: "asc" } }),
    ).toEqual(membershipsAfterFirst);
    expect(await prisma.auditLog.count()).toBe(auditedAfterFirst);
    expect(
      (await discrepancies()).map(({ id: _id, ...row }) => row),
    ).toEqual(
      flaggedAfterFirst,
    );
  });

  it("returns no voter records when the file flags nobody", async () => {
    fs.writeFileSync(
      path.join(workingDirectory, "data", FILE_NAME),
      ROSTER.split("\r\n").slice(0, 2).join("\r\n"),
    );
    try {
      const body = await importRoster(true);
      expect(body.discrepanciesMap).toEqual([]);
      expect(body.recordsWithDiscrepancies).toEqual([]);
    } finally {
      fs.writeFileSync(path.join(workingDirectory, "data", FILE_NAME), ROSTER);
    }
  });
});
