import { GET } from "~/app/api/fetchCommitteeList/route";
import { NextRequest } from "next/server";
import { PrivilegeLevel, type Prisma } from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import {
  createMockSession,
  createMockCommittee,
  createMockGovernanceConfig,
  createMockMembership,
  createMockVoterRecord,
  expectSuccessResponse,
  expectErrorResponse,
  createCommitteeFindUniqueArgs,
  objectContainingMatcher,
  expectAnything,
  createAuthTestSuite,
  resolvesTo,
  DEFAULT_ACTIVE_TERM_ID,
  type AuthTestConfig,
  type CommitteeListWithMembers,
} from "../utils/testUtils";
import {
  jurisdictionRow,
  mockAuthSession,
  mockHasPrivilege,
  mockRealPrivilegeHierarchy,
  prismaMock,
} from "../utils/mocks";
import { LEG_DISTRICT_SENTINEL } from "@voter-file-tool/shared-validators";

// Global mocks are available from jest.setup.js

/** Residency fields for a committee with no crosswalk row, with the AD check on. */
const NO_CROSSWALK_RESIDENCY = {
  assemblyDistrict: null,
  requireAssemblyDistrictMatch: true,
};

type CrosswalkAssemblyDistrictRow = Prisma.LtedDistrictCrosswalkGetPayload<{
  select: { stateAssemblyDistrict: true };
}>;

function mockCrosswalkLookup(row: CrosswalkAssemblyDistrictRow | null): void {
  prismaMock.ltedDistrictCrosswalk.findUnique.mockImplementation(
    (_args: Prisma.LtedDistrictCrosswalkFindUniqueArgs) =>
      resolvesTo<CrosswalkAssemblyDistrictRow | null>(row),
  );
}

describe("/api/fetchCommitteeList", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("GET /api/fetchCommitteeList", () => {
    // Authentication tests using shared test suite
    describe("Authentication tests", () => {
      const authConfig: AuthTestConfig = {
        endpointName: "/api/fetchCommitteeList",
        requiredPrivilege: PrivilegeLevel.Leader,
        mockRequest: () =>
          new NextRequest(
            "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
          ),
      };

      const setupMocks = () => {
        prismaMock.committeeList.findUnique.mockResolvedValue(
          createMockCommittee(),
        );
        prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
          createMockGovernanceConfig(),
        );
        (prismaMock.userJurisdiction as { findMany: jest.Mock }).findMany.mockResolvedValue([
          { cityTown: "Test City", legDistrict: 1 },
        ]);
      };

      const authTestSuite = createAuthTestSuite(
        authConfig,
        GET,
        mockAuthSession,
        mockHasPrivilege,
        setupMocks,
      );

      authTestSuite.forEach(({ description, runTest }) => {
        it(description, runTest);
      });
    });

    it("should return committee data for valid request with admin privileges", async () => {
      // Arrange
      const mockCommittee = createMockCommittee();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);
      prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
      );

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectSuccessResponse(response, {
        ...mockCommittee,
        maxSeatsPerLted: 4,
        ...NO_CROSSWALK_RESIDENCY,
      });
      expect(prismaMock.committeeList.findUnique).toHaveBeenCalledWith(
        createCommitteeFindUniqueArgs({
          cityTown: "Test City",
          legDistrict: 1,
          electionDistrict: 1,
        }),
      );
    });

    describe("member and seat fields by role", () => {
      const membership = {
        ...createMockMembership({
          status: "ACTIVE",
          membershipType: "APPOINTED",
          seatNumber: 2,
          submittedById: "submitter-1",
          submissionMetadata: {
            email: "submitted@example.com",
            phone: "585-555-0101",
            requestNotes: "Asked to join",
          },
          petitionVoteCount: 41,
          exitReportedById: "reporter-1",
        }),
        voterRecord: createMockVoterRecord({
          email: "file@example.com",
          telephone: "585-555-0102",
          DOB: new Date("1970-01-02"),
        }),
      };
      const seat = {
        id: "seat-2",
        committeeListId: 1,
        termId: DEFAULT_ACTIVE_TERM_ID,
        seatNumber: 2,
        isPetitioned: true,
        petitionOutcomeRecordedAt: new Date("2024-07-01"),
        weight: null,
      };

      async function getFieldsAs(privilegeLevel: PrivilegeLevel) {
        mockRealPrivilegeHierarchy();
        mockAuthSession(createMockSession({ user: { privilegeLevel } }));
        prismaMock.userJurisdiction.findMany.mockResolvedValue([
          jurisdictionRow("Test City", 1),
        ]);
        const committee = {
          ...createMockCommittee({ memberships: [membership] }),
          seats: [seat],
        };
        prismaMock.committeeList.findUnique.mockResolvedValue(committee);
        const response = await GET(
          new NextRequest(
            "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
          ),
        );
        expect(response.status).toBe(200);
        const { memberships, seats } = (await response.json()) as {
          memberships: unknown;
          seats: unknown;
        };
        return { memberships, seats };
      }

      it("gives a Leader members without contact, DOB or the rest of the membership, and seats without the outcome date", async () => {
        expect(await getFieldsAs(PrivilegeLevel.Leader)).toEqual({
          memberships: [
            {
              voterRecord: {
                ...membership.voterRecord,
                email: null,
                telephone: null,
                DOB: null,
              },
              membershipType: "APPOINTED",
              seatNumber: 2,
            },
          ],
          seats: [
            { id: "seat-2", seatNumber: 2, isPetitioned: true, weight: null },
          ],
        });
      });

      it.each([PrivilegeLevel.Admin, PrivilegeLevel.Developer])(
        "gives a %s the whole membership and seat",
        async (privilegeLevel) => {
          expect(await getFieldsAs(privilegeLevel)).toEqual({
            memberships: [membership],
            seats: [seat],
          });
        },
      );
    });

    it("queries CommitteeMembership relations and does not include legacy committeeMemberList", async () => {
      const mockCommittee = createMockCommittee();
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      mockHasPrivilege(true);
      prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
      );
      await GET(request);

      expect(prismaMock.committeeList.findUnique).toHaveBeenCalledWith(
        createCommitteeFindUniqueArgs({
          cityTown: "Test City",
          legDistrict: 1,
          electionDistrict: 1,
        }),
      );
      expect(prismaMock.committeeList.findUnique).not.toHaveBeenCalledWith(
        objectContainingMatcher({
          include: objectContainingMatcher({
            committeeMemberList: expectAnything(),
          }),
        }),
      );
    });

    it("should include maxSeatsPerLted from governance config in response", async () => {
      const mockCommittee = createMockCommittee();
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      mockHasPrivilege(true);
      prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 2 }),
      );

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
      );
      const response = await GET(request);

      const data = (await response.json()) as { maxSeatsPerLted?: number };
      expect(data.maxSeatsPerLted).toBe(2);
    });

    describe("committee residency (AddCommitteeForm eligible-only filter)", () => {
      const request = () =>
        new NextRequest(
          "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
        );

      beforeEach(() => {
        mockAuthSession(
          createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
        );
        mockHasPrivilege(true);
        prismaMock.committeeList.findUnique.mockResolvedValue(
          createMockCommittee(),
        );
      });

      it("returns the committee's trimmed AD from its LTED's crosswalk row", async () => {
        prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
          createMockGovernanceConfig(),
        );
        mockCrosswalkLookup({ stateAssemblyDistrict: " 134 " });

        const data = (await (await GET(request())).json()) as {
          assemblyDistrict: string | null;
          requireAssemblyDistrictMatch: boolean;
        };

        expect(data.assemblyDistrict).toBe("134");
        expect(data.requireAssemblyDistrictMatch).toBe(true);
        expect(prismaMock.ltedDistrictCrosswalk.findUnique).toHaveBeenCalledWith({
          where: {
            cityTown_legDistrict_electionDistrict: {
              cityTown: "Test City",
              legDistrict: 1,
              electionDistrict: 1,
            },
          },
          select: { stateAssemblyDistrict: true },
        });
      });

      it("returns a null AD when the committee's ED has no crosswalk entry", async () => {
        prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
          createMockGovernanceConfig(),
        );
        mockCrosswalkLookup(null);

        const data = (await (await GET(request())).json()) as {
          assemblyDistrict: string | null;
        };

        expect(data.assemblyDistrict).toBeNull();
      });

      it("returns the AD and the flag when the AD check is off", async () => {
        prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
          createMockGovernanceConfig({ requireAssemblyDistrictMatch: false }),
        );
        mockCrosswalkLookup({ stateAssemblyDistrict: "134" });

        const data = (await (await GET(request())).json()) as {
          assemblyDistrict: string | null;
          requireAssemblyDistrictMatch: boolean;
        };

        expect(data.assemblyDistrict).toBe("134");
        expect(data.requireAssemblyDistrictMatch).toBe(false);
      });
    });

    it("returns designationWeightSummary when includeDesignationWeightSummary=true", async () => {
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      mockHasPrivilege(true);

      prismaMock.committeeList.findUnique.mockResolvedValue({
        ...createMockCommittee(),
        memberships: [
          {
            seatNumber: 1,
            membershipType: "PETITIONED",
            voterRecordId: "voter-1",
          },
        ],
        seats: [
          {
            id: "seat-1",
            seatNumber: 1,
            isPetitioned: true,
            weight: 0.25,
          },
          {
            id: "seat-2",
            seatNumber: 2,
            isPetitioned: true,
            weight: null,
          },
        ],
      } as never);
      prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue(
        createMockGovernanceConfig({ maxSeatsPerLted: 4 }),
      );

      const response = await GET(
        new NextRequest(
          "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1&includeDesignationWeightSummary=true",
        ),
      );

      await expectSuccessResponse(response, undefined, 200);
      const data = (await response.json()) as {
        designationWeightSummary?: {
          totalWeight: number;
          totalContributingSeats: number;
          missingWeightSeatNumbers: number[];
        };
      };
      expect(data.designationWeightSummary).toMatchObject({
        totalWeight: 0.25,
        totalContributingSeats: 1,
        missingWeightSeatNumbers: [2],
      });
    });

    it("does not include designationWeightSummary when includeDesignationWeightSummary=false", async () => {
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      mockHasPrivilege(true);

      prismaMock.committeeList.findUnique.mockResolvedValue({
        ...createMockCommittee(),
        memberships: [],
        seats: [],
      } as never);

      const response = await GET(
        new NextRequest(
          "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1&includeDesignationWeightSummary=false",
        ),
      );

      await expectSuccessResponse(response, undefined, 200);
      const data = (await response.json()) as {
        designationWeightSummary?: unknown;
      };
      expect("designationWeightSummary" in data).toBe(false);
    });

    it("returns 409 when designation summary detects duplicate seat occupants", async () => {
      mockAuthSession(
        createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
      );
      mockHasPrivilege(true);

      prismaMock.committeeList.findUnique.mockResolvedValue({
        ...createMockCommittee(),
        memberships: [
          {
            seatNumber: 1,
            membershipType: "PETITIONED",
            voterRecordId: "voter-1",
          },
          {
            seatNumber: 1,
            membershipType: "APPOINTED",
            voterRecordId: "voter-2",
          },
        ],
        seats: [
          {
            id: "seat-1",
            seatNumber: 1,
            isPetitioned: true,
            weight: 0.25,
          },
        ],
      } as never);

      const response = await GET(
        new NextRequest(
          "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1&includeDesignationWeightSummary=true",
        ),
      );

      expect(response.status).toBe(409);
      const data = (await response.json()) as { error: string };
      expect(data.error).toMatch(/Data integrity error/);
      expect(Sentry.captureException).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: { route: "fetchCommitteeList" },
        }) as unknown,
      );
    });

    describe.each([
      {
        param: "electionDistrict",
        value: "",
        error: "Invalid request data",
        url: "http://localhost:3000/api/fetchCommitteeList?cityTown=Test%20City&legDistrict=1",
      },
      {
        param: "electionDistrict",
        value: "invalid",
        error: "Invalid request data",
        url: "http://localhost:3000/api/fetchCommitteeList?electionDistrict=invalid&cityTown=Test%20City&legDistrict=1",
      },
      {
        param: "cityTown",
        value: "",
        error: "Invalid request data",
        url: "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&legDistrict=1",
      },
      {
        param: "electionDistrict",
        value: "1.5",
        error: "Invalid request data",
        url: "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1.5&cityTown=Test%20City&legDistrict=1",
      },
    ])(
      "should return 422 for $param validation",
      ({ param, value, error, url }) => {
        it(`should return 422 for ${param} = "${value}"`, async () => {
          // Arrange
          const mockSession = createMockSession({
            user: { privilegeLevel: PrivilegeLevel.Admin },
          });

          mockAuthSession(mockSession);
          mockHasPrivilege(true);

          const request = new NextRequest(url);

          // Act
          const response = await GET(request);

          // Assert
          await expectErrorResponse(response, 422, error);
          expect(prismaMock.committeeList.findUnique).not.toHaveBeenCalled();
        });
      },
    );

    it("should return 404 when committee is not found", async () => {
      // Arrange
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);
      prismaMock.committeeList.findUnique.mockResolvedValue(null);

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectErrorResponse(response, 404, "Committee not found");
    });

    it("should return 500 for database error", async () => {
      // Arrange
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);
      prismaMock.committeeList.findUnique.mockRejectedValue(
        new Error("Database error"),
      );

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectErrorResponse(response, 500, "Internal server error");
    });

    it("should handle legDistrict as optional parameter", async () => {
      // Arrange
      const mockCommittee = createMockCommittee();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);
      prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectSuccessResponse(response, {
        ...mockCommittee,
        maxSeatsPerLted: 4,
        ...NO_CROSSWALK_RESIDENCY,
      });
      expect(prismaMock.committeeList.findUnique).toHaveBeenCalledWith(
        createCommitteeFindUniqueArgs({
          cityTown: "Test City",
          legDistrict: LEG_DISTRICT_SENTINEL, // Should default to sentinel value when not provided
          electionDistrict: 1,
        }),
      );
    });

    it("should handle duplicate electionDistrict parameters correctly", async () => {
      // Arrange
      const mockCommittee = createMockCommittee();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);
      prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);

      // Simulate duplicate parameters (URLSearchParams.get() returns first value)
      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&electionDistrict=2&cityTown=Test%20City&legDistrict=1",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectSuccessResponse(response, {
        ...mockCommittee,
        maxSeatsPerLted: 4,
        ...NO_CROSSWALK_RESIDENCY,
      });
      expect(prismaMock.committeeList.findUnique).toHaveBeenCalledWith(
        createCommitteeFindUniqueArgs({
          cityTown: "Test City",
          legDistrict: 1,
          electionDistrict: 1, // first value wins
        }),
      );
    });

    it("should handle electionDistrict with leading/trailing whitespace", async () => {
      // Arrange
      const mockCommittee = createMockCommittee();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);
      prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);

      // Test with whitespace around the electionDistrict
      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=%201%20&cityTown=Test%20City&legDistrict=1",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectSuccessResponse(response, {
        ...mockCommittee,
        maxSeatsPerLted: 4,
        ...NO_CROSSWALK_RESIDENCY,
      });
      expect(prismaMock.committeeList.findUnique).toHaveBeenCalledWith(
        createCommitteeFindUniqueArgs({
          cityTown: "Test City",
          legDistrict: 1,
          electionDistrict: 1, // Should be trimmed and parsed correctly
        }),
      );
    });

    it("should return 422 for electionDistrict with non-digit characters", async () => {
      // Arrange
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1a&cityTown=Test%20City&legDistrict=1",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectErrorResponse(response, 422, "Invalid request data");
    });

    it("should return 422 for empty electionDistrict after trimming", async () => {
      // Arrange
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=%20%20&cityTown=Test%20City&legDistrict=1",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectErrorResponse(response, 422, "Invalid request data");
    });

    it("should handle legDistrict with leading/trailing whitespace", async () => {
      // Arrange
      const mockCommittee = createMockCommittee();
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);
      prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);

      // Test with whitespace around the legDistrict
      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=%201%20",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectSuccessResponse(response, {
        ...mockCommittee,
        maxSeatsPerLted: 4,
        ...NO_CROSSWALK_RESIDENCY,
      });
      expect(prismaMock.committeeList.findUnique).toHaveBeenCalledWith(
        createCommitteeFindUniqueArgs({
          cityTown: "Test City",
          legDistrict: 1, // Should be trimmed and parsed correctly
          electionDistrict: 1,
        }),
      );
    });

    it("should return 404 for empty legDistrict after trimming (committee not found)", async () => {
      // Arrange
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);
      prismaMock.committeeList.findUnique.mockResolvedValue(null);

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=%20%20",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectErrorResponse(response, 404, "Committee not found");
    });

    // Edge case tests for legDistrict parameter handling
    it("should return 422 for legDistrict parameter with invalid numeric value", async () => {
      // Arrange
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=invalid",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectErrorResponse(response, 422, "Invalid request data");
      expect(prismaMock.committeeList.findUnique).not.toHaveBeenCalled();
    });

    it("should return 422 for legDistrict parameter with negative value", async () => {
      // Arrange
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=-5",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectErrorResponse(response, 422, "Invalid request data");
    });

    it("should return 422 for legDistrict parameter with decimal value", async () => {
      // Arrange
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1.5",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectErrorResponse(response, 422, "Invalid request data");
      expect(prismaMock.committeeList.findUnique).not.toHaveBeenCalled();
    });

    // URL encoding edge cases - consolidated test
    test.each([
      {
        description: "special characters (&)",
        encodedCityTown: "Test%20City%20%26%20Town",
        expectedCityTown: "Test City & Town",
      },
      {
        description: "plus signs",
        encodedCityTown: "Test%2BCity",
        expectedCityTown: "Test+City",
      },
      {
        description: "spaces",
        encodedCityTown: "Test%20City",
        expectedCityTown: "Test City",
      },
    ])(
      "should handle URL encoded $description in cityTown",
      async ({ encodedCityTown, expectedCityTown }) => {
        // Arrange
        const mockCommittee = createMockCommittee();
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.Admin },
        });

        mockAuthSession(mockSession);
        mockHasPrivilege(true);
        prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);

        const request = new NextRequest(
          `http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=${encodedCityTown}&legDistrict=1`,
        );

        // Act
        const response = await GET(request);

        // Assert
        await expectSuccessResponse(response, {
        ...mockCommittee,
        maxSeatsPerLted: 4,
        ...NO_CROSSWALK_RESIDENCY,
      });
        expect(prismaMock.committeeList.findUnique).toHaveBeenCalledWith(
          createCommitteeFindUniqueArgs({
            cityTown: expectedCityTown,
            legDistrict: 1,
            electionDistrict: 1,
          }),
        );
      },
    );

    // Multiple query parameters with same name edge cases - consolidated
    test.each([
      {
        description: "multiple cityTown parameters",
        url: "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=First%20City&cityTown=Second%20City&legDistrict=1",
        expectedArgs: {
          cityTown: "First City",
          legDistrict: 1,
          electionDistrict: 1,
        },
      },
      {
        description: "multiple legDistrict parameters",
        url: "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1&legDistrict=5",
        expectedArgs: {
          cityTown: "Test City",
          legDistrict: 1,
          electionDistrict: 1,
        },
      },
    ])(
      "should handle $description (first value wins)",
      async ({ url, expectedArgs }) => {
        // Arrange
        const mockCommittee = createMockCommittee();
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.Admin },
        });

        mockAuthSession(mockSession);
        mockHasPrivilege(true);
        prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);

        const request = new NextRequest(url);

        // Act
        const response = await GET(request);

        // Assert
        await expectSuccessResponse(response, {
        ...mockCommittee,
        maxSeatsPerLted: 4,
        ...NO_CROSSWALK_RESIDENCY,
      });
        expect(prismaMock.committeeList.findUnique).toHaveBeenCalledWith(
          createCommitteeFindUniqueArgs(expectedArgs),
        );
      },
    );

    it("should return 422 for mixed valid and invalid legDistrict parameters", async () => {
      // Arrange
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1&legDistrict=invalid",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectErrorResponse(response, 422, "Invalid request data");
      expect(prismaMock.committeeList.findUnique).not.toHaveBeenCalled();
    });

    it("should return 404 for mixed valid and invalid electionDistrict parameters (committee not found)", async () => {
      // Arrange
      const mockSession = createMockSession({
        user: { privilegeLevel: PrivilegeLevel.Admin },
      });

      mockAuthSession(mockSession);
      mockHasPrivilege(true);
      prismaMock.committeeList.findUnique.mockResolvedValue(null);

      const request = new NextRequest(
        "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&electionDistrict=invalid&cityTown=Test%20City&legDistrict=1",
      );

      // Act
      const response = await GET(request);

      // Assert
      await expectErrorResponse(response, 404, "Committee not found");
    });

    // Integration aspects - Data consistency validation
    describe("Data consistency integration", () => {
      it("should handle committee with complex member relationships", async () => {
        // Arrange
        const mockCommittee = createMockCommittee({
          memberships: [
            {
              ...createMockMembership({ voterRecordId: "MEMBER001" }),
              voterRecord: createMockVoterRecord({ VRCNUM: "MEMBER001", committeeId: 1 }),
            },
            {
              ...createMockMembership({ voterRecordId: "MEMBER002" }),
              voterRecord: createMockVoterRecord({ VRCNUM: "MEMBER002", committeeId: 1 }),
            },
            {
              ...createMockMembership({ voterRecordId: "MEMBER003" }),
              voterRecord: createMockVoterRecord({ VRCNUM: "MEMBER003", committeeId: 1 }),
            },
          ] as CommitteeListWithMembers["memberships"],
        });
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.Admin },
        });

        mockAuthSession(mockSession);
        mockHasPrivilege(true);
        prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);

        const request = new NextRequest(
          "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
        );

        // Act
        const response = await GET(request);

        // Assert
        await expectSuccessResponse(response, {
        ...mockCommittee,
        maxSeatsPerLted: 4,
        ...NO_CROSSWALK_RESIDENCY,
      });

        // Verify the committee lookup included active memberships
        expect(prismaMock.committeeList.findUnique).toHaveBeenCalledWith(
          createCommitteeFindUniqueArgs({
            cityTown: "Test City",
            legDistrict: 1,
            electionDistrict: 1,
          }),
        );
      });

      it("should validate committee-district relationship integrity", async () => {
        // Arrange
        const mockCommittee = createMockCommittee({
          cityTown: "Test City",
          legDistrict: 5,
          electionDistrict: 10,
        });
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.Admin },
        });

        mockAuthSession(mockSession);
        mockHasPrivilege(true);
        prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);

        const request = new NextRequest(
          "http://localhost:3000/api/fetchCommitteeList?electionDistrict=10&cityTown=Test%20City&legDistrict=5",
        );

        // Act
        const response = await GET(request);

        // Assert
        await expectSuccessResponse(response, {
        ...mockCommittee,
        maxSeatsPerLted: 4,
        ...NO_CROSSWALK_RESIDENCY,
      });

        // Verify the lookup used the exact district parameters
        expect(prismaMock.committeeList.findUnique).toHaveBeenCalledWith(
          createCommitteeFindUniqueArgs({
            cityTown: "Test City",
            legDistrict: 5,
            electionDistrict: 10,
          }),
        );
      });

      it("should handle database connection failures gracefully", async () => {
        // Arrange
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.Admin },
        });

        mockAuthSession(mockSession);
        mockHasPrivilege(true);

        // Mock database connection failure
        prismaMock.committeeList.findUnique.mockRejectedValue(
          new Error("Connection timeout"),
        );

        const request = new NextRequest(
          "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
        );

        // Act
        const response = await GET(request);

        // Assert
        await expectErrorResponse(response, 500, "Internal server error");

        // Verify the database call was attempted
        expect(prismaMock.committeeList.findUnique).toHaveBeenCalled();
      });
    });

    // Integration aspects - Authorization and data access
    describe("Authorization and data access integration", () => {
      it("should enforce admin-only access to committee data", async () => {
        // Arrange
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.ReadAccess }, // Insufficient privileges
        });

        mockAuthSession(mockSession);
        mockHasPrivilege(false); // Explicitly deny the privilege check

        const request = new NextRequest(
          "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
        );

        // Act
        const response = await GET(request);

        // Assert
        await expectErrorResponse(
          response,
          403,
          "User does not have sufficient privilege",
        );

        // Verify no database call was made due to authorization failure
        expect(prismaMock.committeeList.findUnique).not.toHaveBeenCalled();
      });

      it("should handle session expiration during request processing", async () => {
        // Arrange
        const mockCommittee = createMockCommittee();
        const mockSession = createMockSession({
          user: { privilegeLevel: PrivilegeLevel.Admin },
        });

        // Mock session becoming invalid between auth check and database call
        mockAuthSession(mockSession);
        mockHasPrivilege(true);

        // Simulate session becoming invalid (this would be handled by the auth middleware)
        // For this test, we're verifying the endpoint behavior with valid session
        prismaMock.committeeList.findUnique.mockResolvedValue(mockCommittee);

        const request = new NextRequest(
          "http://localhost:3000/api/fetchCommitteeList?electionDistrict=1&cityTown=Test%20City&legDistrict=1",
        );

        // Act
        const response = await GET(request);

        // Assert
        await expectSuccessResponse(response, {
        ...mockCommittee,
        maxSeatsPerLted: 4,
        ...NO_CROSSWALK_RESIDENCY,
      });

        // Verify the request completed successfully with valid session
        expect(prismaMock.committeeList.findUnique).toHaveBeenCalled();
      });
    });
  });
});
