import { type NextRequest } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import { GET, POST } from "~/app/api/admin/committees/missing/route";
import {
  createMockRequest,
  createMockSession,
  createInsufficientPrivilegeTestCases,
  createUnauthenticatedTestCase,
  runAuthTest,
} from "../../utils/testUtils";
import {
  mockAuthSession,
  prismaMock,
  rawQueryMock,
} from "../../utils/mocks";

const queryRawMock = rawQueryMock("$queryRaw");

describe("/api/admin/committees/missing authorization", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const deniedCases = [
    createUnauthenticatedTestCase(),
    ...createInsufficientPrivilegeTestCases(PrivilegeLevel.Admin),
  ];

  it.each(deniedCases)(
    "GET: $description and reads nothing",
    async (testCase) => {
      await runAuthTest(
        testCase,
        GET,
        {} as NextRequest,
        mockAuthSession,
      );
      expect(queryRawMock).not.toHaveBeenCalled();
    },
  );

  it.each(deniedCases)(
    "POST: $description and writes nothing",
    async (testCase) => {
      await runAuthTest(
        testCase,
        POST,
        {} as NextRequest,
        mockAuthSession,
      );
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(prismaMock.committeeList.createMany).not.toHaveBeenCalled();
    },
  );
});

describe("missing-committee preview validation", () => {
  beforeEach(() => {
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
    );
  });

  it.each([{}, { termId: "" }, { termId: 42 }])(
    "rejects invalid payload %j",
    async (body) => {
      const response = await POST(createMockRequest(body));
      expect(response.status).toBe(422);
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    },
  );

  it("rejects a stale term before reading voters or writing committees", async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({
      id: "new-term",
      label: "New term",
      isActive: true,
      startDate: new Date("2026-01-01"),
      endDate: new Date("2028-01-01"),
      createdAt: new Date("2026-01-01"),
      boundaryFile: null,
    });
    const response = await POST(createMockRequest({ termId: "old-term" }));
    expect(response.status).toBe(409);
    expect(queryRawMock).not.toHaveBeenCalled();
    expect(prismaMock.committeeList.createMany).not.toHaveBeenCalled();
    expect(prismaMock.seat.createMany).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });
});
