/**
 * PostgreSQL test helper: proves a failed audit insert leaves a mutation's domain rows unchanged
 * (fail-closed). It doesn't prove the audit row is in the same transaction: a mutation that calls
 * `logAuditEventOrThrow(prisma, …)` inside a `$transaction` passes, although its audit row would
 * survive a later rollback.
 *
 * For `*.pg.integration.test.ts` files only: it installs a real trigger on "AuditLog".
 */
import type { PrismaClient } from "@prisma/client";

const TRIGGER = "test_block_audit_insert";
const FUNCTION = "test_block_audit_insert_fn";
// nextval() is not transactional, so the count of attempts survives the rollback it causes.
const ATTEMPTS = "test_block_audit_insert_attempts";
export const AUDIT_BLOCKED_MESSAGE =
  "audit insert blocked by expectRollsBackWhenAuditFails";

async function blockAuditInserts(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(`DROP SEQUENCE IF EXISTS ${ATTEMPTS}`);
  await prisma.$executeRawUnsafe(`CREATE SEQUENCE ${ATTEMPTS}`);
  await prisma.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION ${FUNCTION}() RETURNS trigger AS $$
    BEGIN
      PERFORM nextval('${ATTEMPTS}');
      RAISE EXCEPTION '${AUDIT_BLOCKED_MESSAGE}';
    END;
    $$ LANGUAGE plpgsql`);
  // A run killed mid-check can leave the trigger behind.
  await prisma.$executeRawUnsafe(
    `DROP TRIGGER IF EXISTS ${TRIGGER} ON "AuditLog"`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER ${TRIGGER} BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION ${FUNCTION}()`,
  );
}

/** Removes the trigger and returns how many audit inserts it refused. */
async function unblockAuditInserts(prisma: PrismaClient): Promise<number> {
  await prisma.$executeRawUnsafe(
    `DROP TRIGGER IF EXISTS ${TRIGGER} ON "AuditLog"`,
  );
  await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${FUNCTION}()`);
  const [row] = await prisma.$queryRawUnsafe<Array<{ attempts: bigint }>>(
    `SELECT CASE WHEN is_called THEN last_value ELSE 0 END AS attempts FROM ${ATTEMPTS}`,
  );
  await prisma.$executeRawUnsafe(`DROP SEQUENCE IF EXISTS ${ATTEMPTS}`);
  return Number(row?.attempts ?? 0);
}

type RollbackCheck<T> = {
  /** The mutation: a route handler call or a lib function. */
  run: () => Promise<unknown>;
  /** Reads the domain rows `run` would change. Compared before and after with toEqual. */
  snapshot: () => Promise<T>;
};

/**
 * Makes every AuditLog insert throw, runs the mutation, and asserts that:
 * - it tried to write an audit row (otherwise this check proves nothing);
 * - it did not report success (it threw, or returned a non-2xx Response);
 * - the domain rows read by `snapshot`, and the AuditLog table, are unchanged.
 *
 * Catches a domain write outside the audit's transaction, a best-effort `logAuditEvent`
 * where `logAuditEventOrThrow` belongs, and a route that swallows the audit error.
 */
export async function expectRollsBackWhenAuditFails<T>(
  prisma: PrismaClient,
  { run, snapshot }: RollbackCheck<T>,
): Promise<void> {
  const before = await snapshot();
  const auditRowsBefore = await prisma.auditLog.count();

  // Routes log the failure; keep the expected error out of the test output.
  const consoleErrorSpy = jest
    .spyOn(console, "error")
    .mockImplementation(() => undefined);
  let result: unknown;
  let threw = false;
  let attempts: number;
  try {
    await blockAuditInserts(prisma);
    try {
      result = await run();
    } catch {
      threw = true;
    }
  } finally {
    attempts = await unblockAuditInserts(prisma);
    consoleErrorSpy.mockRestore();
  }

  if (attempts === 0) {
    throw new Error(
      "expectRollsBackWhenAuditFails: run never tried to write an audit row, so the check proves nothing. Fix the fixture, or the mutation is missing its audit write.",
    );
  }
  if (!threw) {
    if (!(result instanceof Response)) {
      throw new Error(
        "expectRollsBackWhenAuditFails: run resolved although its audit write failed (fail-open audit)",
      );
    }
    if (result.ok) {
      throw new Error(
        `expectRollsBackWhenAuditFails: route returned ${result.status} although its audit write failed (fail-open audit)`,
      );
    }
  }

  expect(await snapshot()).toEqual(before);
  expect(await prisma.auditLog.count()).toBe(auditRowsBefore);
}
