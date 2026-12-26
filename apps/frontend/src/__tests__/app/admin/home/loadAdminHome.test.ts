import {
  AuditAction,
  JobStatus,
  PrivilegeLevel,
  ReportType,
  type AuditLog,
  type Prisma,
  type Report,
  type User,
} from "@prisma/client";
import { GET } from "~/app/api/admin/nav-status/route";
import { loadAdminHome } from "~/app/admin/loadAdminHome";
import {
  mockAuthSession,
  prismaMock,
} from "../../../utils/mocks";
import {
  createMockRequest,
  createMockSession,
  resolvesTo,
  selectedRow,
} from "../../../utils/testUtils";

const TERM = {
  id: "term-1",
  label: "2026–2028",
  startDate: new Date("2026-01-01"),
  endDate: new Date("2027-12-31"),
  isActive: true,
  createdAt: new Date("2026-01-01"),
  boundaryFile: null,
};

function auditRow(action: AuditAction, timestamp: string): AuditLog {
  return {
    id: `audit-${action}`,
    userId: "u1",
    userRole: PrivilegeLevel.Admin,
    action,
    entityType: "CommitteeTerm",
    entityId: "term-1",
    timestamp: new Date(timestamp),
    beforeValue: null,
    afterValue: { label: "2026–2028", isActive: true },
    metadata: null,
  };
}

function mockStatus() {
  prismaMock.committeeTerm.findFirst.mockResolvedValue(TERM);
  prismaMock.committeeMembership.count.mockResolvedValue(3);
  prismaMock.eligibilityFlag.count.mockResolvedValue(12);
  prismaMock.committeeUploadDiscrepancy.count.mockResolvedValue(0);
  prismaMock.report.findFirst.mockResolvedValue(
    selectedRow<Pick<Report, "completedAt">>({
      completedAt: new Date("2026-10-25T16:00:00Z"),
    }),
  );
  prismaMock.auditLog.findFirst.mockImplementation(
    (args?: Prisma.AuditLogFindFirstArgs) =>
      resolvesTo<Pick<AuditLog, "timestamp"> | null>(
        args?.where?.action === AuditAction.CROSSWALK_IMPORTED
          ? { timestamp: new Date("2026-10-26T00:00:00Z") }
          : null,
      ),
  );
}

const STATUS = {
  counts: { pendingReview: 3, eligibilityFlags: 12, discrepancies: 0 },
  lastImported: {
    voterImport: "2026-10-25T16:00:00.000Z",
    ltedCrosswalk: "2026-10-26T00:00:00.000Z",
  },
};

describe("GET /api/admin/nav-status", () => {
  beforeEach(() => {
    mockStatus();
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
    );
  });

  it("returns queue counts and the last successful imports", async () => {
    const response = await GET(createMockRequest({}));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(STATUS);
    expect(prismaMock.report.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ReportType: ReportType.VoterImport,
          status: JobStatus.COMPLETED,
          completedAt: { not: null },
        },
      }),
    );
  });

  it("refuses below Admin without querying", async () => {
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Leader } }),
    );
    const response = await GET(createMockRequest({}));
    expect(response.status).toBe(403);
    expect(prismaMock.committeeMembership.count).not.toHaveBeenCalled();
  });

  it("still returns import dates when there is no active term", async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue(null);
    const response = await GET(createMockRequest({}));
    expect(await response.json()).toEqual({ ...STATUS, counts: {} });
  });
});

describe("loadAdminHome", () => {
  it("adds unused invites and the five latest audit rows to the status", async () => {
    mockStatus();
    // Open invites are counted first, then expired ones.
    prismaMock.invite.count.mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    const row: AuditLog & { user: Pick<User, "name" | "email"> } = {
      ...auditRow(AuditAction.TERM_UPDATED, "2026-11-02T20:00:00Z"),
      user: { name: null, email: "admin@example.com" },
    };
    prismaMock.auditLog.findMany.mockResolvedValue([row]);

    await expect(loadAdminHome()).resolves.toMatchObject({
      term: { id: "term-1", label: "2026–2028" },
      status: STATUS,
      invites: { open: 1, expired: 2 },
      recentAudit: [
        {
          summary: "Term activated: 2026–2028",
          who: "admin@example.com",
          href: "/admin/audit?action=TERM_UPDATED",
        },
      ],
    });
    expect(
      prismaMock.invite.count.mock.calls.map(([args]) => args?.where),
    ).toEqual([
      { usedAt: null, deleted: false, expiresAt: { gt: expect.any(Date) as Date } },
      { usedAt: null, deleted: false, expiresAt: { lte: expect.any(Date) as Date } },
    ]);
    expect(prismaMock.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { timestamp: "desc" }, take: 5 }),
    );
  });
});
