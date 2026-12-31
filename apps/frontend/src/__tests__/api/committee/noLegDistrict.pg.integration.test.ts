/**
 * PostgreSQL-backed proof that a town whose wards are all "000" gets one committee
 * per ED: creating missing committees, adding, submitting, removing and importing
 * the crosswalk, weights and a roster all find the row stored with district -1. The
 * assembly check is off, which is when a mismatch would create a second committee.
 *
 * Needs a database built by `prisma migrate deploy`. Run with
 * `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import type { NextRequest } from "next/server";
import * as xlsx from "xlsx";

jest.mock("~/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "pg-noward-admin", privilegeLevel: "Admin" },
  }),
}));

// It needs storage settings that this test has no use for.
jest.mock("~/lib/s3Utils", () => ({}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-noward-term";
const TOWN = "GREECE";
const TOWN_CODE = "025";
const ED_1 = { cityTown: TOWN, electionDistrict: 1 };

function jsonRequest(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest;
}

function workbookRequest(
  field: string,
  rows: Record<string, string | number>[],
): NextRequest {
  const workbook = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(
    workbook,
    xlsx.utils.json_to_sheet(rows),
    "NEW_LTED_Matrix",
  );
  const bytes = xlsx.write(workbook, {
    type: "buffer",
    bookType: "xlsx",
  }) as Buffer;
  const file = { arrayBuffer: async () => Uint8Array.from(bytes).buffer };
  return {
    formData: async () => ({
      get: (key: string) => (key === field ? file : null),
    }),
  } as unknown as NextRequest;
}

/** One line of the Board of Elections roster, which has 52 unnamed columns. */
function rosterLine(vrcnum: string, name: string, officeName: string): string {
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

describePg("A town with no legislative districts (PostgreSQL)", () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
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
        id: "pg-noward-admin",
        email: "noward-admin@example.org",
        privilegeLevel: PrivilegeLevel.Admin,
      },
    });
    await prisma.committeeGovernanceConfig.create({
      data: {
        id: "pg-noward-governance",
        requiredPartyCode: "DEM",
        maxSeatsPerLted: 4,
        requireAssemblyDistrictMatch: false,
      },
    });
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "PG no-ward term",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
    await prisma.voterRecord.createMany({
      data: [
        ["PGNW1", "000", 1],
        ["PGNW2", "000", 1],
        ["PGNW3", "0", 1],
        ["PGNW4", "000", 2],
        ["PGNW5", "005", 3],
        ["PGNW6", "", 4],
      ].map(([VRCNUM, L_T, electionDistrict]) => ({
        VRCNUM: String(VRCNUM),
        firstName: "Test",
        lastName: String(VRCNUM),
        party: "DEM",
        townCode: TOWN_CODE,
        L_T: String(L_T),
        electionDistrict: Number(electionDistrict),
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: 1,
      })),
    });
  });

  const createMissing = async () => {
    const { POST } = await import("~/app/api/admin/committees/missing/route");
    const response = await POST(jsonRequest({ termId: TERM_ID }));
    expect(response.status).toBe(200);
  };
  const committees = () =>
    prisma.committeeList.findMany({
      orderBy: { electionDistrict: "asc" },
      select: { cityTown: true, legDistrict: true, electionDistrict: true },
    });

  it("creates, fills and empties one committee per ED", async () => {
    await createMissing();
    const created = [
      { cityTown: TOWN, legDistrict: -1, electionDistrict: 1 },
      { cityTown: TOWN, legDistrict: -1, electionDistrict: 2 },
      { cityTown: TOWN, legDistrict: 5, electionDistrict: 3 },
    ];
    // ED 4's voter has a blank ward, so nothing says which committee is theirs.
    expect(await committees()).toEqual(created);

    const { POST: add } = await import("~/app/api/committee/add/route");
    const added = await add(
      jsonRequest({ ...ED_1, memberId: "PGNW1", membershipType: "APPOINTED" }),
    );
    expect([added.status, await added.json()]).toEqual([
      200,
      expect.objectContaining({ success: true }),
    ]);

    const { POST: requestAdd } = await import(
      "~/app/api/committee/requestAdd/route"
    );
    const submitted = await requestAdd(
      jsonRequest({ ...ED_1, addMemberId: "PGNW2", requestNotes: "" }),
    );
    expect([submitted.status, await submitted.json()]).toEqual([
      expect.any(Number),
      expect.objectContaining({ success: true }),
    ]);

    const { POST: remove } = await import("~/app/api/committee/remove/route");
    const removed = await remove(
      jsonRequest({ ...ED_1, memberId: "PGNW1", removalReason: "MOVED_OUT_OF_DISTRICT" }),
    );
    expect(removed.status).toBe(200);

    const memberships = await prisma.committeeMembership.findMany({
      orderBy: { voterRecordId: "asc" },
      select: {
        voterRecordId: true,
        status: true,
        committeeList: { select: { legDistrict: true, electionDistrict: true } },
      },
    });
    const committeeList = { legDistrict: -1, electionDistrict: 1 };
    expect(memberships).toEqual([
      { voterRecordId: "PGNW1", status: "REMOVED", committeeList },
      { voterRecordId: "PGNW2", status: "SUBMITTED", committeeList },
    ]);
    expect(await committees()).toEqual(created);
  });

  it("finds a voter's own committee from ward 000", async () => {
    await createMissing();
    const { committeesForRecords } = await import(
      "~/app/api/lib/recordSearchCommittees"
    );
    const found = await committeesForRecords(
      [{ VRCNUM: "PGNW1", townCode: TOWN_CODE, L_T: "000", electionDistrict: 1 }],
      { id: "pg-noward-admin", privilegeLevel: PrivilegeLevel.Admin },
    );
    expect(JSON.stringify(found.get("PGNW1"))).toContain('"legDistrict":-1');
  });

  it("imports crosswalk ward 000 onto the same key, once, and edits it by hand", async () => {
    await createMissing();
    const { POST: importCrosswalk } = await import(
      "~/app/api/admin/crosswalk/import/route"
    );
    const file = () =>
      workbookRequest("file", [
        { town: TOWN_CODE, ward: "000", district: "1", stleg_dist: "134" },
        { town: TOWN_CODE, ward: "", district: "2", stleg_dist: "134" },
        { town: TOWN_CODE, ward: "005", district: "3", stleg_dist: "134" },
      ]);
    const summaryOf = async (response: Response) =>
      ((await response.json()) as { summary: unknown }).summary;
    expect(await summaryOf(await importCrosswalk(file()))).toMatchObject({
      created: 2,
      skipped: 1,
      errors: [{ row: 3, message: "Row 3: invalid leg district" }],
    });
    expect(await summaryOf(await importCrosswalk(file()))).toMatchObject({
      created: 0,
      unchanged: 2,
    });

    const { POST: save } = await import("~/app/api/admin/crosswalk/route");
    const saved = await save(
      jsonRequest({ ...ED_1, legDistrict: -1, stateAssemblyDistrict: "135" }),
    );
    expect(saved.status).toBe(200);
    expect(
      await prisma.ltedDistrictCrosswalk.findMany({
        orderBy: { electionDistrict: "asc" },
        select: {
          legDistrict: true,
          electionDistrict: true,
          stateAssemblyDistrict: true,
        },
      }),
    ).toEqual([
      { legDistrict: -1, electionDistrict: 1, stateAssemblyDistrict: "135" },
      { legDistrict: 5, electionDistrict: 3, stateAssemblyDistrict: "134" },
    ]);
  });

  it("imports a roster's 000 committees onto the same rows, twice over", async () => {
    await createMissing();
    const before = await committees();
    await prisma.voterRecord.createMany({
      data: [
        ["900000001", "SAMPLE", "JR"],
        ["900000002", "SAMPLE", null],
        ["900000003", "SAMPLE", null],
      ].map(([VRCNUM, lastName, suffixName]) => ({
        VRCNUM: String(VRCNUM),
        firstName: "PAT",
        lastName,
        suffixName,
        houseNum: 10,
        street: "Oak St",
        city: "Testville",
        state: "NY",
        zipCode: "14604",
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: 1,
      })),
    });
    const roster = [
      new Array<string>(52).fill("header").join("\t"),
      rosterLine("900000001", "PAT SAMPLE JR", `${TOWN}/000/001-CC-Democratic`),
      rosterLine("900000002", "PAT SAMPLE", `${TOWN}/005/003-CC-Democratic`),
      rosterLine("900000003", "PAT SAMPLE", `${TOWN}//002-CC-Democratic`),
    ].join("\r\n");

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "no-ward-roster-"));
    fs.mkdirSync(path.join(directory, "data"));
    fs.writeFileSync(path.join(directory, "data", "roster.txt"), roster);
    const { POST: importRoster } = await import(
      "~/app/api/admin/bulkLoadCommittees/route"
    );
    const cwd = jest.spyOn(process, "cwd").mockReturnValue(directory);
    try {
      for (const _run of ["first", "again"]) {
        const response = await importRoster(
          jsonRequest({
            format: "boe-elected-list",
            fileName: "roster.txt",
            dryRun: false,
          }),
        );
        const body: unknown = await response.json();
        expect(body).toMatchObject({
          rejectedRows: [{ sourceRow: 4 }],
        });
        expect(
          await prisma.committeeMembership.findMany({
            orderBy: { voterRecordId: "asc" },
            select: {
              voterRecordId: true,
              status: true,
              committeeList: {
                select: { legDistrict: true, electionDistrict: true },
              },
            },
          }),
        ).toEqual([
          {
            voterRecordId: "900000001",
            status: "ACTIVE",
            committeeList: { legDistrict: -1, electionDistrict: 1 },
          },
          {
            voterRecordId: "900000002",
            status: "ACTIVE",
            committeeList: { legDistrict: 5, electionDistrict: 3 },
          },
        ]);
        expect(await committees()).toEqual(before);
      }
    } finally {
      cwd.mockRestore();
      fs.rmSync(directory, { recursive: true });
    }
  });

  it("imports a weight for ward 000", async () => {
    await createMissing();
    const { POST: importWeights } = await import(
      "~/app/api/admin/weightedTable/import/route"
    );
    const response = await importWeights(
      workbookRequest("weightedTable", [
        { LTED: "000001", "Weighted Vote": 12.5 },
        { LTED: "005003", "Weighted Vote": 7 },
        { LTED: "001", "Weighted Vote": 9 },
      ]),
    );
    expect(await response.json()).toMatchObject({
      matched: 2,
      skipped: [{ reason: "unreadableLted", rows: [{ row: 4, lted: "001" }] }],
    });
    const weights = await prisma.committeeList.findMany({
      orderBy: { electionDistrict: "asc" },
      select: { legDistrict: true, electionDistrict: true, ltedWeight: true },
    });
    expect(weights.map((c) => [c.legDistrict, c.electionDistrict, c.ltedWeight?.toString()])).toEqual([
      [-1, 1, "12.5"],
      [-1, 2, undefined],
      [5, 3, "7"],
    ]);
  });

  it("cannot store district 0", async () => {
    await expect(
      prisma.committeeList.create({
        data: { ...ED_1, legDistrict: 0, termId: TERM_ID },
      }),
    ).rejects.toThrow("CommitteeList_legDistrict_check");
    await expect(
      prisma.ltedDistrictCrosswalk.create({
        data: { ...ED_1, legDistrict: 0, stateAssemblyDistrict: "134" },
      }),
    ).rejects.toThrow("LtedDistrictCrosswalk_legDistrict_check");
  });
});
