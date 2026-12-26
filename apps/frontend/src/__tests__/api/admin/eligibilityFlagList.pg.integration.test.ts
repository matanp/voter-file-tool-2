/**
 * PostgreSQL-backed proof of the eligibility flag list's filters and counts.
 * The "committee has no assembly district" split compares inside a JSON column,
 * where a missing key is SQL NULL and an explicit null is not; only a real
 * database shows whether a flag falls out of both lists.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`. Skips when there is no
 * local test database URL (see jest.pg.env.cjs).
 */
import {
  PrivilegeLevel,
  type EligibilityFlagReason,
  type EligibilityFlagStatus,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";
import type { GET as ListFlags } from "~/app/api/admin/eligibility-flags/route";
import {
  flagMemberName,
  type EligibilityFlagsResponse,
} from "~/app/admin/eligibility-flags/eligibilityFlagModel";
import { createMockRequest, createMockSession } from "../../utils/testUtils";

const mockAuth = jest.fn();
jest.mock("~/auth", () => ({ auth: () => mockAuth() as unknown }));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-flag-list-term";

describePg("Eligibility flag list (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let listFlags: typeof ListFlags;
  const committeeIds: Record<string, number> = {};

  const seedFlag = async (
    id: string,
    [firstName, lastName]: [string, string],
    committee: string,
    reason: EligibilityFlagReason,
    details?: Prisma.InputJsonValue,
    status: EligibilityFlagStatus = "PENDING",
    nameParts: { middleInitial?: string; suffixName?: string } = {},
  ) => {
    const voterRecordId = `PGF_${id}`;
    const committeeListId = committeeIds[committee]!;
    await prisma.voterRecord.create({
      data: {
        VRCNUM: voterRecordId,
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: 1,
        firstName,
        lastName,
        ...nameParts,
      },
    });
    const membership = await prisma.committeeMembership.create({
      data: {
        voterRecordId,
        committeeListId,
        termId: TERM_ID,
        status: "ACTIVE",
        membershipType: "PETITIONED",
      },
    });
    await prisma.eligibilityFlag.create({
      data: {
        id,
        membershipId: membership.id,
        committeeListId,
        voterRecordId,
        termId: TERM_ID,
        reason,
        status,
        ...(details !== undefined ? { details } : {}),
      },
    });
  };

  const list = async (params: Record<string, string> = {}) => {
    const response = await listFlags(
      createMockRequest(
        {},
        { termId: TERM_ID, status: "PENDING", ...params },
        { method: "GET" },
      ),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as EligibilityFlagsResponse;
    return { ...body, ids: body.flags.map((flag) => flag.id) };
  };

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
    ({ GET: listFlags } = await import(
      "~/app/api/admin/eligibility-flags/route"
    ));
    mockAuth.mockResolvedValue(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
    );

    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE
        "AuditLog",
        "EligibilityFlag",
        "CommitteeMembership",
        "Seat",
        "CommitteeList",
        "CommitteeTerm",
        "VoterRecord",
        "User"
      CASCADE`,
    );
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "PG 2026–2028",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
    for (const [key, cityTown, legDistrict, electionDistrict] of [
      ["b2", "PG BTOWN", 2, 1],
      ["a10", "PG ATOWN", 1, 10],
      ["a9", "PG ATOWN", 1, 9],
    ] as const) {
      const row = await prisma.committeeList.create({
        data: { cityTown, legDistrict, electionDistrict, termId: TERM_ID },
      });
      committeeIds[key] = row.id;
    }

    const ad = "ASSEMBLY_DISTRICT_MISMATCH";
    await seedFlag("gap1", ["Gail", "Gap"], "a9", ad, {
      expectedAssemblyDistrict: null,
      voterAssemblyDistrict: "135",
    });
    await seedFlag("gap2", ["Greg", "Gap"], "b2", ad, {
      expectedAssemblyDistrict: null,
      voterAssemblyDistrict: null,
    });
    await seedFlag("moved", ["Jane", "Doe"], "b2", ad, {
      expectedAssemblyDistrict: "136",
      voterAssemblyDistrict: "135",
    });
    await seedFlag("noDetails", ["Nora", "Null"], "a10", ad);
    await seedFlag("noKey", ["Kay", "Less"], "a9", ad, { note: "old" });
    await seedFlag(
      "party",
      ["Janet", "Dole"],
      "a9",
      "PARTY_MISMATCH",
      { expectedPartyCode: "DEM", voterPartyCode: "REP" },
      "PENDING",
      { middleInitial: "Q", suffixName: "JR" },
    );
    await seedFlag(
      "dismissed",
      ["Dana", "Done"],
      "a9",
      "VOTER_NOT_FOUND",
      undefined,
      "DISMISSED",
    );
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  it("splits off the flags whose committee has no district, losing none", async () => {
    const others = await list({ missingCommitteeDistrict: "exclude" });
    const shared = await list({ missingCommitteeDistrict: "only" });
    const all = await list();

    // By town, LD, numeric ED, then last name.
    expect(others.ids).toEqual(["party", "noKey", "noDetails", "moved"]);
    expect(shared.ids).toEqual(["gap1", "gap2"]);
    expect(all.total).toBe(6);
    for (const result of [others, shared, all]) {
      expect(result.missingCommitteeDistrictCount).toBe(2);
      expect(result.statusCounts).toEqual({
        PENDING: 6,
        CONFIRMED: 0,
        DISMISSED: 1,
        RESOLVED_BY_RESCAN: 0,
      });
    }
  });

  it("counts every match when the page holds fewer", async () => {
    const page = await list({ limit: "1", missingCommitteeDistrict: "exclude" });

    expect(page.ids).toEqual(["party"]);
    expect(page.total).toBe(4);
    expect(
      page.committees.map((c) => [c.cityTown, c.electionDistrict, c.count]),
    ).toEqual([
      ["PG ATOWN", 9, 2],
      ["PG ATOWN", 10, 1],
      ["PG BTOWN", 1, 1],
    ]);
    expect(page.areas).toEqual([
      { cityTown: "PG ATOWN", legDistrict: 1 },
      { cityTown: "PG BTOWN", legDistrict: 2 },
    ]);
  });

  it("filters by town, LD and reason", async () => {
    expect((await list({ town: "PG BTOWN" })).ids).toEqual(["moved", "gap2"]);
    expect((await list({ legDistrict: "2" })).ids).toEqual(["moved", "gap2"]);
    const party = await list({ reason: "PARTY_MISMATCH" });
    expect(party.ids).toEqual(["party"]);
    expect(party.missingCommitteeDistrictCount).toBe(0);
    expect(
      (
        await list({
          reason: "PARTY_MISMATCH",
          missingCommitteeDistrict: "only",
        })
      ).ids,
    ).toEqual([]);
  });

  it("returns the member's whole name, and finds them by it", async () => {
    const { flags } = await list({ q: "Janet Q Dole JR" });
    expect(flags.map(flagMemberName)).toEqual(["Janet Q Dole JR"]);
  });

  it("searches names in any order and voter IDs, literally", async () => {
    expect((await list({ q: "doe, jan" })).ids).toEqual(["moved"]);
    expect((await list({ q: "jan" })).ids).toEqual(["party", "moved"]);
    expect((await list({ q: "pgf_gap1" })).ids).toEqual(["gap1"]);
    expect((await list({ q: "%" })).ids).toEqual([]);
    expect((await list({ q: "," })).ids).toEqual([]);
  });
});
