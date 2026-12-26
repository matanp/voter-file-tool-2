/** Who may call POST /api/reports/[id]/rerun. What it does is in rerun.pg.integration.test.ts. */
import { JobStatus, PrivilegeLevel, type Report } from "@prisma/client";
import { POST } from "~/app/api/reports/[id]/rerun/route";
import {
  createAuthTestSuite,
  createMockRequest,
  mockJsonResponse,
} from "../../utils/testUtils";
import {
  jurisdictionRow,
  mockAuthSession,
  prismaMock,
} from "../../utils/mocks";

describe("POST /api/reports/[id]/rerun", () => {
  const originalEnv = process.env;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      START_JOB_SECRET: "start",
      WEBHOOK_SECRET: "webhook",
    };
    globalThis.fetch = jest
      .fn()
      .mockResolvedValue(mockJsonResponse({ success: true, numJobs: 0 }));
  });
  afterAll(() => {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
  });

  createAuthTestSuite(
    {
      endpointName: "/api/reports/[id]/rerun",
      requiredPrivilege: PrivilegeLevel.RequestAccess,
      mockRequest: () => createMockRequest({}),
    },
    (req) => POST(req, { params: Promise.resolve({ id: "r1" }) }),
    mockAuthSession,
    () => {
      prismaMock.report.findFirst.mockResolvedValue({
        status: JobStatus.FAILED,
        attempt: 1,
        options: {
          type: "vacancyReport",
          name: "R",
          format: "pdf",
          scope: "jurisdiction",
          cityTown: "PENFIELD",
        },
      } as Partial<Report> as Report);
      prismaMock.userJurisdiction.findMany.mockResolvedValue([
        jurisdictionRow("PENFIELD", null),
      ]);
      prismaMock.report.updateMany.mockResolvedValue({ count: 1 });
    },
  ).forEach(({ description, runTest }) => {
    it(description, runTest);
  });
});
