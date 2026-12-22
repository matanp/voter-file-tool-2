import { type AuditAction, Prisma, type PrivilegeLevel } from "@prisma/client";

export const SYSTEM_USER_ID = "system";
type AuditLogClient = {
  auditLog: {
    create: (args: Prisma.AuditLogCreateArgs) => Promise<unknown>;
  };
};
type AuditLogManyClient = {
  auditLog: {
    createMany: (args: Prisma.AuditLogCreateManyArgs) => Promise<unknown>;
  };
};

type AuditMetadata = Record<string, unknown> | Prisma.InputJsonValue;

/** Who did it: the user id and their actual (session) privilege, never an acting or assumed role. */
export type AuditActor = {
  userId: string;
  userRole: PrivilegeLevel;
};

/** What was changed: the table-level entity type and its id. */
export type AuditEntity = {
  type: string;
  id: string;
};

/** One audit row, before it is shaped for the AuditLog table. */
export type AuditEvent = {
  actor: AuditActor;
  action: AuditAction;
  entity: AuditEntity;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  metadata?: AuditMetadata;
};

/** Shapes an event as an AuditLog row. Shared by the single and batch writers so they can't drift. */
function buildAuditLogRow({
  actor,
  action,
  entity,
  before,
  after,
  metadata,
}: AuditEvent): Prisma.AuditLogCreateManyInput {
  const beforeValue =
    before === null
      ? Prisma.JsonNull
      : (before as unknown as Prisma.InputJsonValue);
  const afterValue =
    after === null
      ? Prisma.JsonNull
      : (after as unknown as Prisma.InputJsonValue);
  const metadataValue = metadata as Prisma.InputJsonValue | undefined;
  return {
    userId: actor.userId,
    userRole: actor.userRole,
    action,
    entityType: entity.type,
    entityId: entity.id,
    beforeValue,
    afterValue,
    metadata: metadataValue,
  };
}

async function writeAuditEvent(
  client: AuditLogClient,
  event: AuditEvent,
  throwOnError: boolean,
): Promise<void> {
  try {
    await client.auditLog.create({ data: buildAuditLogRow(event) });
  } catch (error) {
    console.error(
      `Failed to log audit event: action=${event.action}, entityType=${event.entity.type}, entityId=${event.entity.id}`,
      error,
    );
    if (throwOnError) {
      throw error;
    }
  }
}

/**
 * Best-effort audit for non-compliance-critical events (reference/config data, diagnostics).
 * Call it with `prisma`, after the change has committed. Never pass a transaction client: a failed
 * insert aborts the transaction, and this function hides the error, so the caller would report
 * success for a change that was rolled back. Inside a transaction, use `logAuditEventOrThrow`.
 */
export async function logAuditEvent(
  client: AuditLogClient,
  event: AuditEvent,
): Promise<void> {
  await writeAuditEvent(client, event, false);
}

/**
 * Fail-closed audit for compliance-critical durable state changes (membership, petitions, etc.).
 * Pass the `$transaction` client that wrote the domain rows, so a failed audit insert rolls them back.
 */
export async function logAuditEventOrThrow(
  client: AuditLogClient,
  event: AuditEvent,
): Promise<void> {
  await writeAuditEvent(client, event, true);
}

/**
 * Fail-closed batch audit: writes every event in one createMany, for a bulk change that
 * would otherwise be one round trip per row. Same row shape as logAuditEventOrThrow.
 */
export async function logAuditEventsOrThrow(
  client: AuditLogManyClient,
  events: AuditEvent[],
): Promise<void> {
  if (events.length === 0) return;
  try {
    await client.auditLog.createMany({ data: events.map(buildAuditLogRow) });
  } catch (error) {
    const actions = Array.from(new Set(events.map((event) => event.action)));
    console.error(
      `Failed to log ${events.length} audit events: actions=${actions.join(",")}`,
      error,
    );
    throw error;
  }
}
