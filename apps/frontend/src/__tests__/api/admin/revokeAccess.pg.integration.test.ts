/**
 * PostgreSQL-backed proof of who may revoke whose access, and that revoking removes
 * every way back in. The locking can only be checked against a real database.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`. Skips when there is no
 * local test database URL (see jest.pg.env.cjs).
 */
import { AuditAction, PrivilegeLevel, type PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import type { DELETE as Revoke } from "~/app/api/admin/users/[id]/access/route";
import type { POST as CreateInvite } from "~/app/api/admin/invites/route";
import type { POST as AssignArea } from "~/app/api/admin/jurisdictions/route";
import type { authAdapter as AuthAdapter } from "~/lib/authAdapter";
import type * as PrivilegeGrant from "~/lib/privilegeGrant";
import type * as ApplyInvite from "~/lib/applyPendingInvite";
import { expectRollsBackWhenAuditFails } from "../../utils/auditRollback";

const mockAuth = jest.fn();
jest.mock("~/auth", () => ({ auth: () => mockAuth() as unknown }));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const { Admin, Developer, Leader, ReadAccess, RequestAccess } = PrivilegeLevel;
const TERM_ID = "pg-revoke-term";
const emailOf = (id: string) => `${id}@pg-revoke.test`;
const tomorrow = () => new Date(Date.now() + 86_400_000);

describePg("Revoking access (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let revokeRoute: typeof Revoke;
  let createInvite: typeof CreateInvite;
  let assignArea: typeof AssignArea;
  let authAdapter: typeof AuthAdapter;
  let lockUserLevels: typeof PrivilegeGrant.lockUserLevels;
  let setPrivilegeGrant: typeof PrivilegeGrant.setPrivilegeGrant;
  let applyPendingInvite: typeof ApplyInvite.applyPendingInvite;

  async function addUser(id: string, level: PrivilegeLevel, granted = true) {
    const email = emailOf(id);
    await prisma.user.create({
      data: {
        id,
        email,
        privilegeLevel: level,
        sessions: { create: { sessionToken: `s-${id}`, expires: tomorrow() } },
      },
    });
    if (granted) {
      await prisma.privilegedUser.create({
        data: { email, privilegeLevel: level },
      });
    }
  }

  const addInvite = (id: string, to: string, createdBy: string) =>
    prisma.invite.create({
      data: {
        id,
        token: `t-${id}`,
        email: emailOf(to),
        privilegeLevel: Leader,
        expiresAt: tomorrow(),
        createdBy,
        jurisdictions: { create: { cityTown: "GREECE", termId: TERM_ID } },
      },
    });

  const revokeAs = (actor: string, level: PrivilegeLevel, target: string) => {
    mockAuth.mockResolvedValue({ user: { id: actor, privilegeLevel: level } });
    return revokeRoute(
      new NextRequest(`http://localhost/api/admin/users/${target}/access`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: target }) },
    );
  };

  const accessOf = async (id: string) => ({
    grant:
      (await prisma.privilegedUser.findUnique({ where: { email: emailOf(id) } }))
        ?.privilegeLevel ?? null,
    level: (await prisma.user.findUniqueOrThrow({ where: { id } }))
      .privilegeLevel,
    sessions: await prisma.session.count({ where: { userId: id } }),
    jurisdictions: await prisma.userJurisdiction.count({
      where: { userId: id },
    }),
    openInvites: await prisma.invite.count({
      where: { email: emailOf(id), usedAt: null, deleted: false },
    }),
  });
  const NO_ACCESS = {
    grant: null,
    level: ReadAccess,
    sessions: 0,
    jurisdictions: 0,
    openInvites: 0,
  };

  beforeAll(async () => {
    ({ DELETE: revokeRoute } = await import(
      "~/app/api/admin/users/[id]/access/route"
    ));
    ({ POST: createInvite } = await import("~/app/api/admin/invites/route"));
    ({ POST: assignArea } = await import(
      "~/app/api/admin/jurisdictions/route"
    ));
    ({ authAdapter } = await import("~/lib/authAdapter"));
    ({ lockUserLevels, setPrivilegeGrant } = await import(
      "~/lib/privilegeGrant"
    ));
    ({ applyPendingInvite } = await import("~/lib/applyPendingInvite"));
    prisma = (await import("~/lib/prisma")).default;
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "PrivilegedUser", "User", "Invite", "AuditLog", "CommitteeTerm" CASCADE`,
    );
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "Test term",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-01-01"),
        isActive: true,
      },
    });
    await addUser("admin", Admin);
    await addUser("dev", Developer);
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  async function addLeaderWithEverything() {
    await addUser("leader", Leader);
    await prisma.userJurisdiction.create({
      data: {
        userId: "leader",
        cityTown: "GREECE",
        termId: TERM_ID,
        createdById: "admin",
      },
    });
    await addInvite("to-leader", "leader", "admin");
  }

  it("removes the grant, sessions, jurisdictions and unused invites, with audit rows", async () => {
    await addLeaderWithEverything();
    await addInvite("from-leader", "friend", "leader");

    const response = await revokeAs("admin", Admin, "leader");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      openInvitesSent: [
        {
          id: "from-leader",
          email: emailOf("friend"),
          privilegeLevel: Leader,
        },
      ],
    });
    expect(await accessOf("leader")).toEqual(NO_ACCESS);
    // Someone else's session and the invite they sent are untouched.
    expect((await accessOf("admin")).sessions).toBe(1);
    expect((await accessOf("admin")).grant).toBe(Admin);
    expect(
      (await prisma.invite.findUniqueOrThrow({ where: { id: "from-leader" } }))
        .deleted,
    ).toBe(false);

    const audit = await prisma.auditLog.findMany({
      orderBy: { entityType: "asc" },
    });
    expect(audit).toMatchObject([
      {
        action: AuditAction.PRIVILEGE_CHANGED,
        userId: "admin",
        userRole: Admin,
        entityType: "User",
        entityId: "leader",
        beforeValue: { privilegeLevel: Leader },
        afterValue: { privilegeLevel: null },
        metadata: {
          email: emailOf("leader"),
          sessionsEnded: 1,
          invitesCancelled: 1,
          jurisdictionsRemoved: 1,
        },
      },
      { action: AuditAction.JURISDICTION_REMOVED, userId: "admin" },
    ]);
  });

  it("changes nothing when the audit row can't be written", async () => {
    await addLeaderWithEverything();
    await expectRollsBackWhenAuditFails(prisma, {
      run: () => revokeAs("admin", Admin, "leader"),
      snapshot: () => accessOf("leader"),
    });
  });

  it.each([Leader, RequestAccess, ReadAccess])(
    "refuses a %s",
    async (level) => {
      await addUser("caller", level);
      await addUser("reader", ReadAccess);
      const before = await accessOf("reader");

      expect((await revokeAs("caller", level, "reader")).status).toBe(403);
      expect(await accessOf("reader")).toEqual(before);
    },
  );

  it.each([Admin, Developer])(
    "refuses an Admin revoking an account at %s, and lets a Developer",
    async (level) => {
      await addUser("target", level);
      await addInvite("to-target", "target", "dev");
      const before = await accessOf("target");

      expect((await revokeAs("admin", Admin, "target")).status).toBe(403);
      expect(await accessOf("target")).toEqual(before);

      expect((await revokeAs("dev", Developer, "target")).status).toBe(200);
      expect(await accessOf("target")).toEqual(NO_ACCESS);
    },
  );

  it.each([
    ["only the User row says Admin", Admin, Leader],
    ["only the grant says Admin", Leader, Admin],
  ])("still counts someone as an Admin when %s", async (_name, level, grant) => {
    await addUser("target", level, false);
    await prisma.privilegedUser.create({
      data: { email: emailOf("target"), privilegeLevel: grant },
    });
    const before = await accessOf("target");

    expect((await revokeAs("admin", Admin, "target")).status).toBe(403);
    expect(await accessOf("target")).toEqual(before);
  });

  it("goes by the caller's level now, not the one their request came in with", async () => {
    await addUser("reader", ReadAccess);
    await prisma.user.update({
      where: { id: "admin" },
      data: { privilegeLevel: ReadAccess },
    });

    expect((await revokeAs("admin", Admin, "reader")).status).toBe(403);
    expect((await accessOf("reader")).sessions).toBe(1);
  });

  it("refuses your own account, an unknown one, and one with nothing to revoke", async () => {
    await addUser("reader", ReadAccess, false);

    expect((await revokeAs("dev", Developer, "dev")).status).toBe(409);
    expect((await revokeAs("dev", Developer, "nobody")).status).toBe(404);
    // Signed in with no grant: there is still a session to end.
    expect((await revokeAs("admin", Admin, "reader")).status).toBe(200);
    expect((await revokeAs("admin", Admin, "reader")).status).toBe(409);
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it("lets only one of two Developers revoking each other succeed", async () => {
    await addUser("dev2", Developer);
    const responses = await Promise.all([
      revokeAs("dev", Developer, "dev2"),
      revokeAs("dev2", Developer, "dev"),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(
      await prisma.privilegedUser.count({
        where: { privilegeLevel: Developer },
      }),
    ).toBe(1);
  });

  it("leaves no access when they accept an invite during the revoke", async () => {
    await addUser("invitee", ReadAccess, false);
    await addInvite("to-invitee", "invitee", "admin");
    let revoking: Promise<Response> | undefined;

    await prisma.$transaction(async (tx) => {
      await applyPendingInvite(emailOf("invitee"), "invitee", { tx });
      revoking = revokeAs("admin", Admin, "invitee");
      // Long enough for the revoke to reach the invite's lock and wait there.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect((await revoking)?.status).toBe(200);
    expect(await accessOf("invitee")).toEqual(NO_ACCESS);
  });

  it("leaves no area when an Admin assigns one during the revoke", async () => {
    await addUser("leader", Leader);
    await prisma.committeeList.create({
      data: {
        cityTown: "GREECE",
        legDistrict: 50,
        electionDistrict: 1,
        termId: TERM_ID,
      },
    });
    let assigning: Promise<Response> | undefined;

    await prisma.$transaction(async (tx) => {
      await setPrivilegeGrant(tx, {
        authority: Admin,
        userId: "leader",
        email: emailOf("leader"),
        privilegeLevel: null,
      });
      mockAuth.mockResolvedValue({
        user: { id: "admin", privilegeLevel: Admin },
      });
      assigning = assignArea(
        new NextRequest("http://localhost/api/admin/jurisdictions", {
          method: "POST",
          body: JSON.stringify({
            userId: "leader",
            cityTown: "GREECE",
            legDistrict: 50,
            termId: TERM_ID,
          }),
        }),
      );
      // Long enough for it to pass its first check and wait for the lock.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect((await assigning)?.status).toBe(400);
    expect((await accessOf("leader")).jurisdictions).toBe(0);
  });

  it("creates no session when the sign-in started before the revoke committed", async () => {
    await addUser("leader", Leader);
    let signingIn: Promise<unknown> | undefined;

    await prisma.$transaction(async (tx) => {
      await setPrivilegeGrant(tx, {
        authority: Admin,
        userId: "leader",
        email: emailOf("leader"),
        privilegeLevel: null,
      });
      await tx.session.deleteMany({ where: { userId: "leader" } });
      signingIn = Promise.resolve(
        authAdapter.createSession!({
          sessionToken: "late",
          userId: "leader",
          expires: tomorrow(),
        }),
      ).catch((error: unknown) => error);
      // Long enough for it to reach the lock and wait there.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect(await signingIn).toBeInstanceOf(Error);
    expect((await accessOf("leader")).sessions).toBe(0);
  });

  it("doesn't deadlock with an Admin assigning an area", async () => {
    await addUser("leader", Leader);
    let revoking: Promise<Response> | undefined;

    // The assign route's steps: lock the Leader, then insert a row that refers to the Admin.
    await prisma.$transaction(async (tx) => {
      await lockUserLevels(tx, ["leader"]);
      revoking = revokeAs("admin", Admin, "leader");
      // Long enough for the revoke to lock the Admin and wait for the Leader.
      await new Promise((resolve) => setTimeout(resolve, 300));
      await tx.userJurisdiction.create({
        data: {
          userId: "leader",
          cityTown: "GREECE",
          termId: TERM_ID,
          createdById: "admin",
        },
      });
    });

    expect((await revoking)?.status).toBe(200);
    expect(await accessOf("leader")).toEqual(NO_ACCESS);
  });

  it("an invite gives only its own areas when old ones outlived the grant", async () => {
    await addUser("invitee", ReadAccess, false);
    await prisma.userJurisdiction.createMany({
      data: ["GREECE", "PENFIELD"].map((cityTown) => ({
        userId: "invitee",
        cityTown,
        termId: TERM_ID,
        createdById: "admin",
      })),
    });
    await addInvite("to-invitee", "invitee", "admin");

    expect(
      (await applyPendingInvite(emailOf("invitee"), "invitee")).status,
    ).toBe("applied");
    expect(
      await prisma.userJurisdiction.findMany({
        where: { userId: "invitee" },
        select: { cityTown: true },
      }),
    ).toEqual([{ cityTown: "GREECE" }]);
    expect(
      await prisma.auditLog.count({
        where: { action: AuditAction.JURISDICTION_REMOVED },
      }),
    ).toBe(2);
  });

  it("lets them be invited back, but not someone who still has a grant", async () => {
    await addLeaderWithEverything();
    const invite = () => {
      mockAuth.mockResolvedValue({
        user: { id: "admin", privilegeLevel: Admin },
      });
      return createInvite(
        new NextRequest("http://localhost/api/admin/invites", {
          method: "POST",
          body: JSON.stringify({
            email: emailOf("leader"),
            privilegeLevel: RequestAccess,
          }),
        }),
      );
    };
    expect((await invite()).status).toBe(400);

    await revokeAs("admin", Admin, "leader");
    expect((await invite()).status).toBe(200);
    await applyPendingInvite(emailOf("leader"), "leader");
    expect(await accessOf("leader")).toMatchObject({
      grant: RequestAccess,
      level: RequestAccess,
      jurisdictions: 0,
    });
  });

  it.each([
    ["both rows say", Admin],
    ["only the User row says", RequestAccess],
  ])("the grant writer lowers an Admin only for a Developer, when %s so", async (_name, grant) => {
    await addUser("target", Admin, false);
    await prisma.privilegedUser.create({
      data: { email: emailOf("target"), privilegeLevel: grant },
    });
    const lower = (authority: PrivilegeLevel) =>
      prisma.$transaction((tx) =>
        setPrivilegeGrant(tx, {
          authority,
          userId: "target",
          email: emailOf("target"),
          privilegeLevel: Leader,
        }),
      );

    await expect(lower(Admin)).rejects.toMatchObject({ status: 403 });
    expect(await accessOf("target")).toMatchObject({
      grant,
      level: Admin,
    });
    await lower(Developer);
    expect(await accessOf("target")).toMatchObject({
      grant: Leader,
      level: Leader,
    });
  });

  it("an invite can't lower an Admin", async () => {
    await addUser("target", Admin);
    await addInvite("to-target", "target", "admin");

    await expect(
      applyPendingInvite(emailOf("target"), "target"),
    ).rejects.toMatchObject({ status: 403 });
    expect(await accessOf("target")).toMatchObject({
      grant: Admin,
      level: Admin,
      openInvites: 1,
    });
  });
});
