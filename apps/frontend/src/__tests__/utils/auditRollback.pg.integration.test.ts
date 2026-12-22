/**
 * PostgreSQL-backed check of the expectRollsBackWhenAuditFails helper itself: it passes an
 * atomic mutation and fails a fail-open one, and one that writes no audit row at all.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import { AuditAction, PrivilegeLevel, type PrismaClient } from "@prisma/client";
import { logAuditEvent, logAuditEventOrThrow } from "~/lib/auditLog";
import { expectRollsBackWhenAuditFails } from "./auditRollback";

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const ADMIN_ID = "pg-audit-rollback-admin";
const actor = { userId: ADMIN_ID, userRole: PrivilegeLevel.Admin };

describePg("expectRollsBackWhenAuditFails (PostgreSQL)", () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog", "CommitteeTerm", "User" CASCADE`,
    );
    await prisma.user.create({
      data: {
        id: ADMIN_ID,
        email: "audit-rollback@example.org",
        privilegeLevel: PrivilegeLevel.Admin,
      },
    });
  });

  const termData = {
    label: "Rollback term",
    startDate: new Date("2026-01-01"),
    endDate: new Date("2028-12-31"),
  };
  const snapshot = () =>
    prisma.committeeTerm.findMany({ orderBy: { id: "asc" } });

  it("passes when the domain write and the audit share a transaction", async () => {
    await expectRollsBackWhenAuditFails(prisma, {
      run: () =>
        prisma.$transaction(async (tx) => {
          const term = await tx.committeeTerm.create({ data: termData });
          await logAuditEventOrThrow(tx, {
            actor,
            action: AuditAction.TERM_CREATED,
            entity: { type: "CommitteeTerm", id: term.id },
          });
        }),
      snapshot,
    });

    // The trigger is gone afterwards: audit writes work again.
    await logAuditEventOrThrow(prisma, {
      actor,
      action: AuditAction.TERM_CREATED,
      entity: { type: "CommitteeTerm", id: "after" },
    });
    expect(await prisma.auditLog.count()).toBe(1);
  });

  it("fails a domain write committed before a best-effort audit", async () => {
    await expect(
      expectRollsBackWhenAuditFails(prisma, {
        run: async () => {
          const term = await prisma.committeeTerm.create({ data: termData });
          await logAuditEvent(prisma, {
            actor,
            action: AuditAction.TERM_CREATED,
            entity: { type: "CommitteeTerm", id: term.id },
          });
        },
        snapshot,
      }),
    ).rejects.toThrow(/fail-open audit/);
  });

  it("fails a route that reports success although the audit failed", async () => {
    await expect(
      expectRollsBackWhenAuditFails(prisma, {
        run: async () => {
          await logAuditEvent(prisma, {
            actor,
            action: AuditAction.TERM_CREATED,
            entity: { type: "CommitteeTerm", id: "x" },
          });
          return Response.json({ ok: true }, { status: 201 });
        },
        snapshot,
      }),
    ).rejects.toThrow(/route returned 201/);
  });

  it("fails a domain write that throws after committing outside the audit transaction", async () => {
    await expect(
      expectRollsBackWhenAuditFails(prisma, {
        run: async () => {
          const term = await prisma.committeeTerm.create({ data: termData });
          await prisma.$transaction(async (tx) => {
            await logAuditEventOrThrow(tx, {
              actor,
              action: AuditAction.TERM_CREATED,
              entity: { type: "CommitteeTerm", id: term.id },
            });
          });
        },
        snapshot,
      }),
      // The snapshot comparison fails, showing the row that stayed.
    ).rejects.toThrow(/Rollback term/);
    expect(await prisma.committeeTerm.count()).toBe(1);
  });

  it("fails a mutation that never writes an audit row", async () => {
    await expect(
      expectRollsBackWhenAuditFails(prisma, {
        run: () =>
          prisma.$transaction((tx) =>
            tx.committeeTerm.create({ data: termData }),
          ),
        snapshot,
      }),
    ).rejects.toThrow(/never tried to write an audit row/);
  });
});
