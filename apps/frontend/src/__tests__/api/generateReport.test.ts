/**
 * Tests for POST /api/generateReport.
 * Tested: 401/403 auth, ldCommittees + voterList success, 400 for invalid body,
 * 500 when START_JOB_SECRET or WEBHOOK_SECRET missing, 500 + FAILED when PDF API fails or returns success=false,
 * 500 when session missing user.id (Gap 1), HMAC/gzip request format (Gap 2).
 */
import { POST } from "~/app/api/generateReport/route";
import type {
  ErrorResponse,
  GenerateReportData,
} from "@voter-file-tool/shared-validators";
import { PrivilegeLevel, JobStatus } from "@prisma/client";
import {
  createMockRequest,
  createMockSession,
  createAuthTestSuite,
  expectSuccessResponse,
  mockJsonResponse,
  parseJsonResponse,
  getMockCallArgs,
  type ErrorResponseBody,
  type AuthTestConfig,
} from "../utils/testUtils";
import {
  mockAuthSession,
  mockHasPrivilege,
  mockRealPrivilegeHierarchy,
  jurisdictionRow,
  prismaMock,
} from "../utils/mocks";
import { hasPrivilegeFor } from "~/lib/utils";
import { instantYear } from "~/lib/dateUtils";
import { gunzipSync } from "node:zlib";
import * as Sentry from "@sentry/nextjs";
import { isStartJobSigned } from "../../../../report-server/src/webhookUtils";

const MOCK_REPORT_ID = "cltestreportid123456789";
/** A primary next June: always upcoming, whenever the tests run. */
const PRIMARY_DAY = `${new Date().getUTCFullYear() + 1}-06-22`;
const electionDate = (day: string, isPrimary: boolean, id = 1) => ({
  id,
  date: new Date(`${day}T00:00:00Z`),
  isPrimary,
});

describe("/api/generateReport", () => {
  const originalEnv = process.env;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      START_JOB_SECRET: "test-start-job-secret",
      WEBHOOK_SECRET: "test-webhook-secret",
    };
    globalThis.fetch = jest
      .fn()
      .mockResolvedValue(mockJsonResponse({ success: true, numJobs: 0 }));
    prismaMock.electionDate.findMany.mockResolvedValue([
      electionDate(PRIMARY_DAY, true),
    ]);
  });

  afterAll(() => {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
  });

  describe("POST /api/generateReport", () => {
    describe("Authentication tests", () => {
      const authConfig: AuthTestConfig = {
        endpointName: "/api/generateReport",
        requiredPrivilege: PrivilegeLevel.RequestAccess,
        mockRequest: () =>
          createMockRequest({
            type: "ldCommittees",
            name: "Test Report",
            format: "pdf",
          }),
      };

      const setupMocks = () => {
        prismaMock.report.create.mockResolvedValue({
          id: MOCK_REPORT_ID,
        } as never);
        prismaMock.report.update.mockResolvedValue({} as never);
      };

      const authTestSuite = createAuthTestSuite(
        authConfig,
        POST,
        mockAuthSession,
        mockHasPrivilege,
        setupMocks,
      );

      authTestSuite.forEach(({ description, runTest }) => {
        it(description, runTest);
      });
    });

    it("should return reportId and jobsAhead on success", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.create.mockResolvedValue({
        id: MOCK_REPORT_ID,
      } as never);
      prismaMock.report.update.mockResolvedValue({} as never);

      const request = createMockRequest({
        type: "ldCommittees",
        name: "Test Report",
        format: "pdf",
      });

      const response = await POST(request);

      await expectSuccessResponse(response, {
        reportId: MOCK_REPORT_ID,
        jobsAhead: 0,
      });
      expect(prismaMock.report.create).toHaveBeenCalled();
      expect(globalThis.fetch).toHaveBeenCalled();
      expect(prismaMock.report.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: MOCK_REPORT_ID },
          data: expect.objectContaining({
            status: JobStatus.PROCESSING,
          }) as Record<string, unknown>,
        }),
      );
    });

    it("should send a gzipped body with a signature the report server accepts", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.create.mockResolvedValue({
        id: MOCK_REPORT_ID,
      } as never);
      prismaMock.report.update.mockResolvedValue({} as never);

      const request = createMockRequest({
        type: "ldCommittees",
        name: "Test Report",
        format: "pdf",
      });

      await POST(request);

      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
      const fetchArgs = getMockCallArgs(globalThis.fetch as jest.Mock);
      const fetchOptions = fetchArgs[1] as RequestInit | undefined;

      const headers = fetchOptions?.headers as
        | Record<string, string>
        | undefined;
      const body = fetchOptions?.body;
      expect(body).toBeDefined();
      expect(body).toBeInstanceOf(Uint8Array);
      const bytes = body as Uint8Array;
      expect(bytes.length).toBeGreaterThan(0);
      expect(bytes[0]).toBe(0x1f);
      expect(bytes[1]).toBe(0x8b);
      expect(
        isStartJobSigned(
          {
            body: Buffer.from(bytes),
            timestamp: headers?.["x-webhook-timestamp"],
            signature: headers?.["x-webhook-signature"],
          },
          "test-start-job-secret",
        ),
      ).toBe(true);
    });

    it("should succeed with absenteeReport type", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.Admin },
        }),
      );
      mockRealPrivilegeHierarchy();
      prismaMock.report.create.mockResolvedValue({
        id: MOCK_REPORT_ID,
      } as never);
      prismaMock.report.update.mockResolvedValue({} as never);

      const request = createMockRequest({
        type: "absenteeReport",
        name: "Absentee Report",
        format: "xlsx",
        csvFileKey: "csv-uploads/12345-data.csv",
      });

      const response = await POST(request);

      await expectSuccessResponse(response, {
        reportId: MOCK_REPORT_ID,
        jobsAhead: 0,
      });
    });

    describe("voterImport version check", () => {
      const year = instantYear(new Date());
      const importRequest = (overrides: Record<string, unknown>) =>
        createMockRequest({
          type: "voterImport",
          name: "Import",
          format: "txt",
          fileKey: "voter-file-uploads/1-file.txt",
          fileName: "file.txt",
          year,
          recordEntryNumber: 3,
          ...overrides,
        });

      beforeEach(() => {
        mockAuthSession(
          createMockSession({
            user: { id: "user-1", privilegeLevel: PrivilegeLevel.Admin },
          }),
        );
        mockHasPrivilege(true);
        prismaMock.voterRecord.findFirst.mockResolvedValue({
          latestRecordEntryYear: year,
          latestRecordEntryNumber: 2,
        } as never);
        prismaMock.report.create.mockResolvedValue({
          id: MOCK_REPORT_ID,
        } as never);
        prismaMock.report.update.mockResolvedValue({} as never);
      });

      it("starts the next entry without a confirmation", async () => {
        const response = await POST(importRequest({}));
        expect(response.status).toBe(200);
      });

      it("starts the first import into an empty database", async () => {
        prismaMock.voterRecord.findFirst.mockResolvedValue(null);
        const response = await POST(importRequest({ recordEntryNumber: 1 }));
        expect(response.status).toBe(200);
      });

      it.each([
        ["entry number", { recordEntryNumber: 1 }],
        ["year", { year: year - 1, recordEntryNumber: 9 }],
      ])(
        "refuses an older %s, whatever is confirmed, and sends no job",
        async (_name, version) => {
          const response = await POST(
            importRequest({
              ...version,
              confirmedWarnings: ["sameEntry", "skipsEntry", "futureYear"],
            }),
          );

          expect(response.status).toBe(409);
          const body = await parseJsonResponse<ErrorResponseBody>(response);
          expect(body.error).toContain(`the latest import, ${year} entry 2`);
          expect(prismaMock.report.create).not.toHaveBeenCalled();
          expect(globalThis.fetch).not.toHaveBeenCalled();
        },
      );

      it.each([
        ["the same version", { recordEntryNumber: 2 }, "sameEntry"],
        ["a skipped entry", { recordEntryNumber: 4 }, "skipsEntry"],
        [
          "a future year",
          { year: year + 1, recordEntryNumber: 1 },
          "futureYear",
        ],
      ])(
        "needs a confirmation for %s",
        async (_name, version, code: string) => {
          const refused = await POST(
            importRequest({
              ...version,
              // Confirming something else doesn't count.
              confirmedWarnings: [
                "sameEntry",
                "skipsEntry",
                "futureYear",
              ].filter((other) => other !== code),
            }),
          );
          expect(refused.status).toBe(409);
          expect(await refused.json()).toMatchObject({
            unconfirmedWarnings: [code],
          });
          expect(globalThis.fetch).not.toHaveBeenCalled();

          const allowed = await POST(
            importRequest({ ...version, confirmedWarnings: [code] }),
          );
          expect(allowed.status).toBe(200);
          // The worker checks the version again, so the job carries the confirmation.
          const [, init] = getMockCallArgs(globalThis.fetch as jest.Mock);
          const job: unknown = JSON.parse(
            gunzipSync((init as { body: Uint8Array }).body).toString(),
          );
          expect(job).toMatchObject({ confirmedWarnings: [code] });
        },
      );
    });

    describe("which privilege may request each report type", () => {
      const scoped = {
        name: "Report",
        format: "pdf",
        scope: "jurisdiction",
        cityTown: "PENFIELD",
      };
      const file = { name: "Report", format: "xlsx" };
      // Bodies the schema accepts, so a refusal can only come from the privilege check.
      const CASES: Record<
        GenerateReportData["type"],
        { adminOnly: boolean; body: Record<string, unknown> }
      > = {
        voterImport: {
          adminOnly: true,
          body: {
            format: "txt",
            fileKey: "voter-file-uploads/1-voters.txt",
            fileName: "voters.txt",
            year: new Date().getFullYear(),
            recordEntryNumber: 1,
          },
        },
        absenteeReport: {
          adminOnly: true,
          body: { ...file, csvFileKey: "csv-uploads/1-data.csv" },
        },
        voterList: { adminOnly: true, body: { ...file, searchQuery: [] } },
        ldCommittees: { adminOnly: true, body: file },
        designatedPetition: {
          adminOnly: true,
          body: {
            format: "pdf",
            payload: {
              candidates: [
                { name: "Cand One", office: "Chair", address: "1 Main St" },
              ],
              vacancyAppointments: [{ name: "Vac One", address: "2 Main St" }],
              party: "DEM",
              electionDate: PRIMARY_DAY,
              numPages: 1,
            },
          },
        },
        petitionOutcomesReport: { adminOnly: true, body: scoped },
        committeeRoster: { adminOnly: false, body: scoped },
        signInSheet: { adminOnly: false, body: scoped },
        designationWeightSummary: { adminOnly: false, body: scoped },
        vacancyReport: { adminOnly: false, body: scoped },
        changesReport: {
          adminOnly: false,
          body: { ...scoped, dateFrom: "2026-01-01", dateTo: "2026-02-01" },
        },
      };
      const ADMINS: PrivilegeLevel[] = [
        PrivilegeLevel.Admin,
        PrivilegeLevel.Developer,
      ];
      const table = Object.entries(CASES).flatMap(([type, reportCase]) =>
        Object.values(PrivilegeLevel).map((level) => ({
          type,
          level,
          body: reportCase.body,
          // A RequestAccess user has no jurisdiction, so scoped types refuse them too.
          status:
            ADMINS.includes(level) ||
            (level === PrivilegeLevel.Leader && !reportCase.adminOnly)
              ? 200
              : 403,
        })),
      );

      it.each(table)(
        "$type for $level: $status",
        async ({ type, level, body, status }) => {
          mockAuthSession(
            createMockSession({
              user: { id: "user-1", privilegeLevel: level },
            }),
          );
          mockRealPrivilegeHierarchy();
          prismaMock.userJurisdiction.findMany.mockResolvedValue(
            level === PrivilegeLevel.Leader
              ? [jurisdictionRow("PENFIELD", null)]
              : [],
          );
          prismaMock.voterRecord.findFirst.mockResolvedValue(null);
          prismaMock.report.create.mockResolvedValue({
            id: MOCK_REPORT_ID,
          } as never);
          prismaMock.report.update.mockResolvedValue({} as never);

          const response = await POST(createMockRequest({ type, ...body }));

          expect(response.status).toBe(status);
          expect(globalThis.fetch).toHaveBeenCalledTimes(
            status === 200 ? 1 : 0,
          );
        },
      );
    });

    it("should return 403 when Leader requests countywide vacancy report", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.Leader },
        }),
      );
      jest
        .mocked(hasPrivilegeFor)
        .mockImplementation(
          (_principal, required) => required !== PrivilegeLevel.Admin,
        );

      const request = createMockRequest({
        type: "vacancyReport",
        name: "Vacancy Report",
        format: "xlsx",
        scope: "countywide",
      });

      const response = await POST(request);

      expect(response.status).toBe(403);
      const json = await parseJsonResponse<ErrorResponseBody>(response);
      expect(json.error).toContain("countywide");
      expect(prismaMock.report.create).not.toHaveBeenCalled();
    });

    it("should return 403 when Leader requests legacy ldCommittees report", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.Leader },
        }),
      );
      jest
        .mocked(hasPrivilegeFor)
        .mockImplementation(
          (_principal, required) => required !== PrivilegeLevel.Admin,
        );

      const request = createMockRequest({
        type: "ldCommittees",
        name: "Legacy Committee Report",
        format: "pdf",
      });

      const response = await POST(request);

      expect(response.status).toBe(403);
      const json = await parseJsonResponse<ErrorResponseBody>(response);
      expect(json.error).toContain("ldCommittees");
      expect(prismaMock.report.create).not.toHaveBeenCalled();
    });

    describe("designatedPetition is Admin-only", () => {
      const petitionBody = (day = PRIMARY_DAY) =>
        createMockRequest({
          type: "designatedPetition",
          name: "Petition",
          format: "pdf",
          payload: {
            candidates: [
              {
                name: "Cand One",
                office: "County Committee",
                address: "1 Main St",
              },
            ],
            vacancyAppointments: [{ name: "Vac One", address: "2 Main St" }],
            party: "DEM",
            electionDate: day,
            numPages: 1,
          },
        });

      it.each([PrivilegeLevel.Leader, PrivilegeLevel.RequestAccess])(
        "returns 403 for %s and creates no report",
        async (privilegeLevel) => {
          mockAuthSession(
            createMockSession({ user: { id: "user-1", privilegeLevel } }),
          );
          jest
            .mocked(hasPrivilegeFor)
            .mockImplementation(
              (_principal, required) => required !== PrivilegeLevel.Admin,
            );

          const response = await POST(petitionBody());

          expect(response.status).toBe(403);
          const json = await parseJsonResponse<ErrorResponseBody>(response);
          expect(json.error).toContain("designatedPetition");
          expect(prismaMock.report.create).not.toHaveBeenCalled();
          expect(globalThis.fetch).not.toHaveBeenCalled();
        },
      );

      it("succeeds for Admin", async () => {
        mockAuthSession(
          createMockSession({
            user: { id: "admin-1", privilegeLevel: PrivilegeLevel.Admin },
          }),
        );
        mockHasPrivilege(true);
        prismaMock.report.create.mockResolvedValue({
          id: MOCK_REPORT_ID,
        } as never);
        prismaMock.report.update.mockResolvedValue({} as never);

        const response = await POST(petitionBody());

        await expectSuccessResponse(response, {
          reportId: MOCK_REPORT_ID,
          jobsAhead: 0,
        });
        expect(jest.mocked(hasPrivilegeFor)).toHaveBeenCalledWith(
          PrivilegeLevel.Admin,
          PrivilegeLevel.Admin,
        );
      });

      describe("names only an upcoming primary", () => {
        beforeEach(() => {
          mockAuthSession(
            createMockSession({
              user: { id: "admin-1", privilegeLevel: PrivilegeLevel.Admin },
            }),
          );
          mockHasPrivilege(true);
          prismaMock.report.create.mockResolvedValue({
            id: MOCK_REPORT_ID,
          } as never);
          prismaMock.report.update.mockResolvedValue({} as never);
        });
        afterEach(() => jest.useRealTimers());

        const nextYear = new Date().getUTCFullYear() + 1;
        it.each([
          ["a past primary", "2025-06-24", true],
          ["an upcoming general election", `${nextYear}-11-02`, false],
        ])(
          "refuses %s with a 409 and creates no report",
          async (_, day, isPrimary) => {
            prismaMock.electionDate.findMany.mockResolvedValue([
              electionDate(day, isPrimary, 2),
            ]);

            const response = await POST(petitionBody(day));

            expect(response.status).toBe(409);
            const json = await parseJsonResponse<ErrorResponseBody>(response);
            expect(json.error).toContain("upcoming primary");
            expect(prismaMock.report.create).not.toHaveBeenCalled();
            expect(globalThis.fetch).not.toHaveBeenCalled();
          },
        );

        it("refuses a date that isn't on record", async () => {
          const response = await POST(petitionBody(`${nextYear}-06-29`));

          expect(response.status).toBe(409);
          expect(prismaMock.report.create).not.toHaveBeenCalled();
        });

        it("asks the database for primaries only", async () => {
          await POST(petitionBody());

          expect(prismaMock.electionDate.findMany).toHaveBeenCalledWith({
            where: { isPrimary: true },
          });
        });

        it("accepts a primary on its own day, until midnight in New York", async () => {
          prismaMock.electionDate.findMany.mockResolvedValue([
            electionDate("2026-06-23", true),
          ]);
          jest.useFakeTimers({
            now: new Date("2026-06-24T03:59:00Z"),
            doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
          });
          const onTheDay = await POST(petitionBody("2026-06-23"));
          expect(onTheDay.status).toBe(200);

          jest.setSystemTime(new Date("2026-06-24T04:01:00Z"));
          const dayAfter = await POST(petitionBody("2026-06-23"));
          expect(dayAfter.status).toBe(409);
        });
      });
    });

    describe("petitionOutcomesReport is Admin-only", () => {
      it("returns 403 for a Leader even within their jurisdiction", async () => {
        mockAuthSession(
          createMockSession({
            user: { id: "leader-1", privilegeLevel: PrivilegeLevel.Leader },
          }),
        );
        jest
          .mocked(hasPrivilegeFor)
          .mockImplementation(
            (_principal, required) => required !== PrivilegeLevel.Admin,
          );
        (
          prismaMock.userJurisdiction as unknown as { findMany: jest.Mock }
        ).findMany.mockResolvedValue([
          { cityTown: "ROCHESTER", legDistrict: 1 },
        ]);

        const response = await POST(
          createMockRequest({
            type: "petitionOutcomesReport",
            name: "Petition Outcomes",
            format: "xlsx",
            scope: "jurisdiction",
            cityTown: "ROCHESTER",
            legDistrict: 1,
          }),
        );

        expect(response.status).toBe(403);
        const json = await parseJsonResponse<ErrorResponseBody>(response);
        expect(json.error).toContain("petitionOutcomesReport");
        expect(prismaMock.report.create).not.toHaveBeenCalled();
        expect(globalThis.fetch).not.toHaveBeenCalled();
      });

      it("succeeds for Admin", async () => {
        mockAuthSession(
          createMockSession({
            user: { id: "admin-1", privilegeLevel: PrivilegeLevel.Admin },
          }),
        );
        mockHasPrivilege(true);
        prismaMock.report.create.mockResolvedValue({
          id: MOCK_REPORT_ID,
        } as never);
        prismaMock.report.update.mockResolvedValue({} as never);

        const response = await POST(
          createMockRequest({
            type: "petitionOutcomesReport",
            name: "Petition Outcomes",
            format: "xlsx",
            scope: "countywide",
          }),
        );

        await expectSuccessResponse(response, {
          reportId: MOCK_REPORT_ID,
          jobsAhead: 0,
        });
      });
    });

    describe("changesReport job payload carries includePetitionOutcomes from actual privilege", () => {
      function sentPayload(): Record<string, unknown> {
        const fetchArgs = getMockCallArgs(globalThis.fetch as jest.Mock);
        const body = (fetchArgs[1] as RequestInit).body as Uint8Array;
        return JSON.parse(gunzipSync(body).toString("utf-8")) as Record<
          string,
          unknown
        >;
      }

      const changesRequest = () =>
        createMockRequest({
          type: "changesReport",
          name: "Changes",
          format: "xlsx",
          scope: "jurisdiction",
          cityTown: "ROCHESTER",
          legDistrict: 1,
          dateFrom: "2026-01-01",
          dateTo: "2026-06-30",
          // A client cannot opt itself in; the schema strips this.
          includePetitionOutcomes: true,
        });

      beforeEach(() => {
        prismaMock.report.create.mockResolvedValue({
          id: MOCK_REPORT_ID,
        } as never);
        prismaMock.report.update.mockResolvedValue({} as never);
        (
          prismaMock.userJurisdiction as unknown as { findMany: jest.Mock }
        ).findMany.mockResolvedValue([
          { cityTown: "ROCHESTER", legDistrict: 1 },
        ]);
      });

      it("sends false for a Leader", async () => {
        mockAuthSession(
          createMockSession({
            user: { id: "leader-1", privilegeLevel: PrivilegeLevel.Leader },
          }),
        );
        jest
          .mocked(hasPrivilegeFor)
          .mockImplementation(
            (_principal, required) => required !== PrivilegeLevel.Admin,
          );

        const response = await POST(changesRequest());

        expect(response.status).toBe(200);
        expect(sentPayload()).toMatchObject({
          type: "changesReport",
          includePetitionOutcomes: false,
        });
      });

      it("sends true for an Admin", async () => {
        mockAuthSession(
          createMockSession({
            user: { id: "admin-1", privilegeLevel: PrivilegeLevel.Admin },
          }),
        );
        mockHasPrivilege(true);

        const response = await POST(changesRequest());

        expect(response.status).toBe(200);
        expect(sentPayload()).toMatchObject({
          type: "changesReport",
          includePetitionOutcomes: true,
        });
      });

      it("does not add the flag to other report types", async () => {
        mockAuthSession(
          createMockSession({
            user: { id: "admin-1", privilegeLevel: PrivilegeLevel.Admin },
          }),
        );
        mockHasPrivilege(true);

        await POST(
          createMockRequest({
            type: "vacancyReport",
            name: "Vacancy",
            format: "xlsx",
            scope: "countywide",
          }),
        );

        expect(sentPayload()).not.toHaveProperty("includePetitionOutcomes");
      });
    });

    it("should return 403 when Leader requests committeeRoster with countywide scope", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.Leader },
        }),
      );
      jest
        .mocked(hasPrivilegeFor)
        .mockImplementation(
          (_principal, required) => required !== PrivilegeLevel.Admin,
        );

      const request = createMockRequest({
        type: "committeeRoster",
        name: "Committee Roster",
        format: "xlsx",
        scope: "countywide",
      });

      const response = await POST(request);

      expect(response.status).toBe(403);
      const json = await parseJsonResponse<ErrorResponseBody>(response);
      expect(json.error).toContain("cannot generate countywide");
      expect(prismaMock.report.create).not.toHaveBeenCalled();
    });

    it("should return 422 when jurisdiction scope is missing cityTown", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "admin-1", privilegeLevel: PrivilegeLevel.Admin },
        }),
      );
      mockHasPrivilege(true);

      const request = createMockRequest({
        type: "vacancyReport",
        name: "Vacancy Report",
        format: "pdf",
        scope: "jurisdiction",
      });

      const response = await POST(request);

      expect(response.status).toBe(422);
      const json = await parseJsonResponse<ErrorResponse>(response);
      expect(JSON.stringify(json)).toContain("cityTown");
      expect(prismaMock.report.create).not.toHaveBeenCalled();
    });

    it.each([["DOB"], ["VRCNUM"], ["party"]])(
      "should return 422 when committeeRoster includeFields contains %s",
      async (field) => {
        mockAuthSession(
          createMockSession({
            user: { id: "admin-1", privilegeLevel: PrivilegeLevel.Admin },
          }),
        );
        mockHasPrivilege(true);

        const request = createMockRequest({
          type: "committeeRoster",
          name: "Roster",
          format: "xlsx",
          scope: "countywide",
          includeFields: ["telephone", field],
        });

        const response = await POST(request);

        expect(response.status).toBe(422);
        const json = await parseJsonResponse<ErrorResponseBody>(response);
        expect(json.error).toBe("Invalid request data");
        expect(prismaMock.report.create).not.toHaveBeenCalled();
      },
    );

    it("should allow Leader committeeRoster generation for assigned jurisdiction", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "leader-1", privilegeLevel: PrivilegeLevel.Leader },
        }),
      );
      jest
        .mocked(hasPrivilegeFor)
        .mockImplementation(
          (_principal, required) => required !== PrivilegeLevel.Admin,
        );
      (
        prismaMock.userJurisdiction as unknown as { findMany: jest.Mock }
      ).findMany.mockResolvedValue([{ cityTown: "ROCHESTER", legDistrict: 1 }]);
      prismaMock.report.create.mockResolvedValue({
        id: MOCK_REPORT_ID,
      } as never);
      prismaMock.report.update.mockResolvedValue({} as never);

      const request = createMockRequest({
        type: "committeeRoster",
        name: "Rochester LD1 Roster",
        format: "pdf",
        scope: "jurisdiction",
        cityTown: "ROCHESTER",
        legDistrict: 1,
      });

      const response = await POST(request);

      await expectSuccessResponse(response, {
        reportId: MOCK_REPORT_ID,
        jobsAhead: 0,
      });
      expect(prismaMock.report.create).toHaveBeenCalled();
    });

    it("should return 403 when Leader requests committeeRoster outside assigned jurisdiction", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "leader-1", privilegeLevel: PrivilegeLevel.Leader },
        }),
      );
      jest
        .mocked(hasPrivilegeFor)
        .mockImplementation(
          (_principal, required) => required !== PrivilegeLevel.Admin,
        );
      (
        prismaMock.userJurisdiction as unknown as { findMany: jest.Mock }
      ).findMany.mockResolvedValue([{ cityTown: "ROCHESTER", legDistrict: 2 }]);

      const request = createMockRequest({
        type: "committeeRoster",
        name: "Unauthorized Roster",
        format: "pdf",
        scope: "jurisdiction",
        cityTown: "ROCHESTER",
        legDistrict: 1,
      });

      const response = await POST(request);

      expect(response.status).toBe(403);
      const json = await parseJsonResponse<ErrorResponseBody>(response);
      expect(json.error).toContain("requested jurisdiction");
      expect(prismaMock.report.create).not.toHaveBeenCalled();
    });

    it("should succeed with designationWeightSummary type (Admin, countywide)", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.Admin },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.create.mockResolvedValue({
        id: MOCK_REPORT_ID,
      } as never);
      prismaMock.report.update.mockResolvedValue({} as never);

      const request = createMockRequest({
        type: "designationWeightSummary",
        name: "Weight Summary",
        format: "xlsx",
        scope: "countywide",
      });

      const response = await POST(request);

      await expectSuccessResponse(response, {
        reportId: MOCK_REPORT_ID,
        jobsAhead: 0,
      });
    });

    it("should return 403 when Leader requests designationWeightSummary with countywide scope", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.Leader },
        }),
      );
      jest
        .mocked(hasPrivilegeFor)
        .mockImplementation(
          (_principal, required) => required !== PrivilegeLevel.Admin,
        );

      const request = createMockRequest({
        type: "designationWeightSummary",
        name: "Weight Summary",
        format: "xlsx",
        scope: "countywide",
      });

      const response = await POST(request);

      expect(response.status).toBe(403);
      const json = await parseJsonResponse<ErrorResponseBody>(response);
      expect(json.error).toContain("cannot generate countywide");
    });

    it("should succeed with vacancyReport type when Admin", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.Admin },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.create.mockResolvedValue({
        id: MOCK_REPORT_ID,
      } as never);
      prismaMock.report.update.mockResolvedValue({} as never);

      const request = createMockRequest({
        type: "vacancyReport",
        name: "Vacancy Report",
        format: "xlsx",
        scope: "countywide",
      });

      const response = await POST(request);

      await expectSuccessResponse(response, {
        reportId: MOCK_REPORT_ID,
        jobsAhead: 0,
      });
    });

    it("should return 500 and mark FAILED when PDF API returns ok but success=false", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.create.mockResolvedValue({
        id: MOCK_REPORT_ID,
      } as never);
      prismaMock.report.update.mockResolvedValue({} as never);
      globalThis.fetch = jest
        .fn()
        .mockResolvedValue(
          mockJsonResponse({ success: false, message: "Queue full" }),
        );

      const request = createMockRequest({
        type: "ldCommittees",
        name: "Test Report",
        format: "pdf",
      });

      const response = await POST(request);

      expect(response.status).toBe(500);
      expect(prismaMock.report.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: MOCK_REPORT_ID },
          data: expect.objectContaining({
            status: JobStatus.FAILED,
          }) as Record<string, unknown>,
        }),
      );
    });

    it("should return 422 for invalid request body", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "1", privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);

      const request = createMockRequest({
        type: "invalidType",
        name: "Test",
      });

      const response = await POST(request);

      expect(response.status).toBe(422);
      const json = await parseJsonResponse<ErrorResponseBody>(response);
      expect(json.error).toBe("Invalid request data");
    });

    it("should return 401 when session.user.id is falsy, create no report, and not call PDF API", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "", privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);

      const request = createMockRequest({
        type: "ldCommittees",
        name: "Test Report",
        format: "pdf",
      });

      const response = await POST(request);

      expect(response.status).toBe(401);
      expect(prismaMock.report.create).not.toHaveBeenCalled();
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it.each(["START_JOB_SECRET", "WEBHOOK_SECRET"])(
      "should return 500 and start no job when %s is not set",
      async (name) => {
        delete process.env[name];
        mockAuthSession(
          createMockSession({
            user: {
              id: "user-1",
              privilegeLevel: PrivilegeLevel.RequestAccess,
            },
          }),
        );
        mockHasPrivilege(true);
        prismaMock.report.create.mockResolvedValue({
          id: MOCK_REPORT_ID,
        } as never);
        prismaMock.report.update.mockResolvedValue({} as never);

        const response = await POST(
          createMockRequest({
            type: "ldCommittees",
            name: "Test Report",
            format: "pdf",
          }),
        );

        expect(response.status).toBe(500);
        const json = await parseJsonResponse<ErrorResponseBody>(response);
        expect(json.error).toBe("Internal server error");
        expect(globalThis.fetch).not.toHaveBeenCalled();
      },
    );

    it("should report the status when the refusal is an HTML page", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.create.mockResolvedValue({
        id: MOCK_REPORT_ID,
      } as never);
      prismaMock.report.update.mockResolvedValue({} as never);
      globalThis.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 429,
        json: () => Promise.reject(new SyntaxError("Unexpected token '<'")),
      });

      const response = await POST(
        createMockRequest({
          type: "ldCommittees",
          name: "Test Report",
          format: "pdf",
        }),
      );

      expect(response.status).toBe(500);
      expect(Sentry.captureException).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "The report server refused the job: HTTP 429",
        }),
        expect.anything(),
      );
    });

    it("should return 500 and mark report FAILED when PDF API fails", async () => {
      mockAuthSession(
        createMockSession({
          user: { id: "user-1", privilegeLevel: PrivilegeLevel.RequestAccess },
        }),
      );
      mockHasPrivilege(true);
      prismaMock.report.create.mockResolvedValue({
        id: MOCK_REPORT_ID,
      } as never);
      prismaMock.report.update.mockResolvedValue({} as never);
      globalThis.fetch = jest
        .fn()
        .mockResolvedValue(
          mockJsonResponse(
            { success: false, message: "Error" },
            { status: 500 },
          ),
        );

      const request = createMockRequest({
        type: "ldCommittees",
        name: "Test Report",
        format: "pdf",
      });

      const response = await POST(request);

      expect(response.status).toBe(500);
      expect(prismaMock.report.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: MOCK_REPORT_ID },
          data: expect.objectContaining({
            status: JobStatus.FAILED,
          }) as Record<string, unknown>,
        }),
      );
    });
  });
});
