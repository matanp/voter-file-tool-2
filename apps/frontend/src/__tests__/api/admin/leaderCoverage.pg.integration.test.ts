/**
 * PostgreSQL-backed proof of which assignments and invites count toward Leader coverage: the
 * filters on term, privilege and invite state run in the database.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`. Skips when there is no
 * local test database URL (see jest.pg.env.cjs).
 */
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import type { GET as CoverageGet } from "~/app/api/admin/leader-coverage/route";
import type { LeaderCoverageResponse } from "~/lib/committees/leaderCoverage";

jest.mock("~/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "pg-admin", privilegeLevel: "Admin" },
  }),
}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-coverage-term";
const OTHER_TERM_ID = "pg-coverage-other-term";
const HOUR_MS = 60 * 60 * 1000;

describePg("Leader coverage (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let get: typeof CoverageGet;

  beforeAll(async () => {
    ({ GET: get } = await import("~/app/api/admin/leader-coverage/route"));
    prisma = (await import("~/lib/prisma")).default;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  const readBody = async () => {
    const response = await get(
      new NextRequest("http://localhost/api/admin/leader-coverage"),
    );
    expect(response.status).toBe(200);
    return response.text();
  };

  /** Each area as "TOWN LD" → its state. */
  const readStates = async () => {
    const { areas } = JSON.parse(await readBody()) as LeaderCoverageResponse;
    return Object.fromEntries(
      areas.map((a) => [`${a.cityTown} ${a.legDistrict}`, a.state]),
    );
  };

  const assign = async (
    id: string,
    scope: { cityTown: string; legDistrict: number | null; termId?: string },
    privilegeLevel: PrivilegeLevel = PrivilegeLevel.Leader,
  ) => {
    await prisma.user.create({
      data: {
        id,
        email: `${id}@example.com`,
        name: `Name ${id}`,
        privilegeLevel,
        jurisdictions: {
          create: { termId: TERM_ID, ...scope, createdById: "pg-admin" },
        },
      },
    });
  };

  const invite = async (
    id: string,
    scope: { cityTown: string; legDistrict: number | null; termId?: string },
    overrides: {
      expiresAt?: Date;
      usedAt?: Date;
      deleted?: boolean;
      privilegeLevel?: PrivilegeLevel;
    } = {},
  ) => {
    await prisma.invite.create({
      data: {
        email: `${id}@example.com`,
        token: `token-${id}`,
        privilegeLevel: PrivilegeLevel.Leader,
        expiresAt: new Date(Date.now() + HOUR_MS),
        createdBy: "pg-admin",
        ...overrides,
        jurisdictions: { create: { termId: TERM_ID, ...scope } },
      },
    });
  };

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE
        "InviteJurisdiction",
        "Invite",
        "UserJurisdiction",
        "CommitteeList",
        "CommitteeTerm",
        "User"
      CASCADE`,
    );
    await prisma.user.create({
      data: {
        id: "pg-admin",
        email: "pg-admin@internal",
        privilegeLevel: PrivilegeLevel.Admin,
      },
    });
    for (const [id, isActive] of [
      [TERM_ID, true],
      [OTHER_TERM_ID, false],
    ] as const) {
      await prisma.committeeTerm.create({
        data: {
          id,
          label: id,
          startDate: new Date("2026-01-01"),
          endDate: new Date("2028-12-31"),
          isActive,
        },
      });
    }
    await prisma.committeeList.createMany({
      data: [
        ["GREECE", 7, 1, TERM_ID],
        ["GREECE", 5, 1, TERM_ID],
        ["GREECE", 5, 2, TERM_ID],
        ["CHILI", 5, 1, TERM_ID],
        ["PENFIELD", 9, 1, OTHER_TERM_ID],
      ].map(([cityTown, legDistrict, electionDistrict, termId]) => ({
        cityTown: cityTown as string,
        legDistrict: legDistrict as number,
        electionDistrict: electionDistrict as number,
        termId: termId as string,
      })),
    });
  });

  it("returns each area of the active term once, in order, even with no Leader", async () => {
    const none = { state: "noLeader", leaders: [], hasOpenInvite: false };
    expect(JSON.parse(await readBody())).toEqual({
      termId: TERM_ID,
      areas: [
        { cityTown: "CHILI", legDistrict: 5, ...none },
        { cityTown: "GREECE", legDistrict: 5, ...none },
        { cityTown: "GREECE", legDistrict: 7, ...none },
      ],
    });
  });

  it("counts Leaders assigned to a district or to the whole town", async () => {
    await assign("town", { cityTown: "GREECE", legDistrict: null });
    await assign("district", { cityTown: "GREECE", legDistrict: 5 });

    const { areas } = JSON.parse(await readBody()) as LeaderCoverageResponse;
    expect(areas.map((a) => [a.state, a.leaders])).toEqual([
      ["noLeader", []],
      ["hasLeader", ["Name district", "Name town"]],
      ["hasLeader", ["Name town"]],
    ]);
  });

  it("ignores another term's assignments and accounts that aren't Leaders", async () => {
    await assign("other-term", {
      cityTown: "GREECE",
      legDistrict: null,
      termId: OTHER_TERM_ID,
    });
    await assign(
      "demoted",
      { cityTown: "GREECE", legDistrict: 5 },
      PrivilegeLevel.ReadAccess,
    );
    await assign(
      "promoted",
      { cityTown: "CHILI", legDistrict: 5 },
      PrivilegeLevel.Admin,
    );

    expect(await readStates()).toEqual({
      "CHILI 5": "noLeader",
      "GREECE 5": "noLeader",
      "GREECE 7": "noLeader",
    });
  });

  it("counts open Leader invites for a district or the whole town, without their tokens or emails", async () => {
    await invite("secret-a", { cityTown: "GREECE", legDistrict: null });
    await invite("secret-b", { cityTown: "CHILI", legDistrict: 5 });

    expect(await readStates()).toEqual({
      "CHILI 5": "leaderInvited",
      "GREECE 5": "leaderInvited",
      "GREECE 7": "leaderInvited",
    });
    expect(await readBody()).not.toMatch(/secret|token|@/);
  });

  it("ignores invites that are expired, used, deleted, for another term or not for a Leader", async () => {
    const scope = { cityTown: "GREECE", legDistrict: 5 };
    await invite("expired", scope, {
      expiresAt: new Date(Date.now() - HOUR_MS),
    });
    await invite("used", scope, { usedAt: new Date() });
    await invite("deleted", scope, { deleted: true });
    await invite("other-term", { ...scope, termId: OTHER_TERM_ID });
    await invite("admin", scope, { privilegeLevel: PrivilegeLevel.Admin });

    expect((await readStates())["GREECE 5"]).toBe("noLeader");
  });
});
