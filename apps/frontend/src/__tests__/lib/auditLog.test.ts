import { AuditAction, Prisma, PrivilegeLevel } from "@prisma/client";
import {
  logAuditEvent,
  logAuditEventOrThrow,
  logAuditEventsOrThrow,
  SYSTEM_USER_ID,
} from "~/lib/auditLog";
import { prismaMock } from "../utils/mocks";
import {
  expectAuditLogCreate,
  createMockSession,
} from "../utils/testUtils";

describe("auditLog", () => {
  describe("SYSTEM_USER_ID", () => {
    it("equals 'system'", () => {
      expect(SYSTEM_USER_ID).toBe("system");
    });
  });

  describe("logAuditEvent", () => {
    it("creates an AuditLog record with correct fields", async () => {
      const session = createMockSession();
      const user = session.user;
      const userId = user.id ?? "test-user-id";
      prismaMock.auditLog.create.mockResolvedValue({} as never);

      await logAuditEvent(prismaMock, {
        actor: { userId, userRole: user.privilegeLevel },
        action: AuditAction.MEMBER_ACTIVATED,
        entity: { type: "CommitteeMembership", id: "membership-123" },
        before: null,
        after: { status: "ACTIVE" },
      });

      expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          userId,
          userRole: user.privilegeLevel,
          action: AuditAction.MEMBER_ACTIVATED,
          entityType: "CommitteeMembership",
          entityId: "membership-123",
          beforeValue: Prisma.JsonNull,
          afterValue: { status: "ACTIVE" },
        }),
      );
    });

    it("handles before=null and after populated (new entity creation)", async () => {
      prismaMock.auditLog.create.mockResolvedValue({} as never);

      await logAuditEvent(prismaMock, {
        actor: { userId: "user-1", userRole: PrivilegeLevel.Admin },
        action: AuditAction.MEMBER_SUBMITTED,
        entity: { type: "CommitteeMembership", id: "membership-456" },
        before: null,
        after: { status: "SUBMITTED" },
      });

      expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          beforeValue: Prisma.JsonNull,
          afterValue: { status: "SUBMITTED" },
        }),
      );
    });

    it("handles both before and after populated (status transition)", async () => {
      prismaMock.auditLog.create.mockResolvedValue({} as never);

      await logAuditEvent(prismaMock, {
        actor: { userId: "user-2", userRole: PrivilegeLevel.Admin },
        action: AuditAction.MEMBER_ACTIVATED,
        entity: { type: "CommitteeMembership", id: "membership-789" },
        before: { status: "CONFIRMED" },
        after: { status: "ACTIVE", activatedAt: "2024-01-15" },
      });

      expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          beforeValue: { status: "CONFIRMED" },
          afterValue: { status: "ACTIVE", activatedAt: "2024-01-15" },
        }),
      );
    });

    it("does not throw when prisma.auditLog.create rejects — logs to console.error", async () => {
      const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation();
      prismaMock.auditLog.create.mockRejectedValue(new Error("DB connection lost"));

      await expect(
        logAuditEvent(prismaMock, {
          actor: { userId: "user-3", userRole: PrivilegeLevel.Admin },
          action: AuditAction.MEMBER_REMOVED,
          entity: { type: "CommitteeMembership", id: "membership-999" },
          before: { status: "ACTIVE" },
          after: { status: "REMOVED" },
        }),
      ).resolves.toBeUndefined();

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        "Failed to log audit event: action=MEMBER_REMOVED, entityType=CommitteeMembership, entityId=membership-999",
        expect.any(Error),
      );
      consoleErrorSpy.mockRestore();
    });

    it("throws when logAuditEventOrThrow is used and audit insert fails", async () => {
      const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation();
      prismaMock.auditLog.create.mockRejectedValue(new Error("DB connection lost"));

      await expect(
        logAuditEventOrThrow(prismaMock, {
          actor: { userId: "user-throw", userRole: PrivilegeLevel.Admin },
          action: AuditAction.MEMBER_REMOVED,
          entity: { type: "CommitteeMembership", id: "membership-throw" },
          before: { status: "ACTIVE" },
          after: { status: "REMOVED" },
        }),
      ).rejects.toThrow("DB connection lost");

      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });

    it("passes metadata when provided", async () => {
      prismaMock.auditLog.create.mockResolvedValue({} as never);

      await logAuditEvent(prismaMock, {
        actor: { userId: "user-4", userRole: PrivilegeLevel.Admin },
        action: AuditAction.DISCREPANCY_RESOLVED,
        entity: { type: "CommitteeUploadDiscrepancy", id: "disc-1" },
        before: { discrepancy: "old" },
        after: { discrepancy: "resolved" },
        metadata: { reason: "Manual override", ip: "127.0.0.1" },
      });

      expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
        expectAuditLogCreate({
          metadata: { reason: "Manual override", ip: "127.0.0.1" },
        }),
      );
    });
  });

  describe("logAuditEventsOrThrow", () => {
    it("writes every event in one createMany, shaped like a single audit row", async () => {
      prismaMock.auditLog.createMany.mockResolvedValue({ count: 2 });

      await logAuditEventsOrThrow(prismaMock, [
        {
          actor: { userId: "user-1", userRole: PrivilegeLevel.Developer },
          action: AuditAction.SEAT_PETITIONED_BACKFILLED,
          entity: { type: "Seat", id: "seat-1" },
          before: { isPetitioned: false },
          after: { isPetitioned: true },
          metadata: { seatNumber: 1 },
        },
        {
          actor: { userId: "user-1", userRole: PrivilegeLevel.Developer },
          action: AuditAction.SEAT_PETITIONED_BACKFILLED,
          entity: { type: "Seat", id: "seat-2" },
          before: null,
        },
      ]);

      expect(prismaMock.auditLog.createMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.auditLog.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: "user-1",
            userRole: PrivilegeLevel.Developer,
            action: AuditAction.SEAT_PETITIONED_BACKFILLED,
            entityType: "Seat",
            entityId: "seat-1",
            beforeValue: { isPetitioned: false },
            afterValue: { isPetitioned: true },
            metadata: { seatNumber: 1 },
          },
          {
            userId: "user-1",
            userRole: PrivilegeLevel.Developer,
            action: AuditAction.SEAT_PETITIONED_BACKFILLED,
            entityType: "Seat",
            entityId: "seat-2",
            beforeValue: Prisma.JsonNull,
            afterValue: undefined,
            metadata: undefined,
          },
        ],
      });
    });

    it("writes nothing for an empty batch", async () => {
      await logAuditEventsOrThrow(prismaMock, []);

      expect(prismaMock.auditLog.createMany).not.toHaveBeenCalled();
    });

    it("throws when the batch insert fails", async () => {
      const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation();
      prismaMock.auditLog.createMany.mockRejectedValue(
        new Error("DB connection lost"),
      );

      await expect(
        logAuditEventsOrThrow(prismaMock, [
          {
            actor: { userId: "user-1", userRole: PrivilegeLevel.Developer },
            action: AuditAction.SEAT_PETITIONED_BACKFILLED,
            entity: { type: "Seat", id: "seat-1" },
          },
        ]),
      ).rejects.toThrow("DB connection lost");

      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });
  });
});
