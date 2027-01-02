import { PrivilegeLevel } from "@prisma/client";
import { loadScopedReportFormData } from "~/lib/loadScopedReportFormData";
import { DEFAULT_ACTIVE_TERM_ID } from "../utils/testUtils";
import { prismaMock } from "../utils/mocks";

type UserJurisdictionMock = { findMany: jest.Mock };

function getUserJurisdictionMock(): UserJurisdictionMock {
  return (prismaMock as unknown as { userJurisdiction: UserJurisdictionMock })
    .userJurisdiction;
}

describe("loadScopedReportFormData", () => {
  it("loads nothing below Leader", async () => {
    const user = { id: "user-1", privilegeLevel: PrivilegeLevel.ReadAccess };

    const result = await loadScopedReportFormData(user);

    expect(result.committeeLists).toEqual([]);
    expect(prismaMock.committeeList.findMany).not.toHaveBeenCalled();
  });

  it("returns empty committees for Leader with no jurisdictions", async () => {
    const user = { id: "leader-1", privilegeLevel: PrivilegeLevel.Leader };
    getUserJurisdictionMock().findMany.mockResolvedValue([]);

    const result = await loadScopedReportFormData(user);

    expect(result.committeeLists).toEqual([]);
    expect(prismaMock.committeeList.findMany).not.toHaveBeenCalled();
  });

  it("loads jurisdiction-filtered committees for Leader", async () => {
    const user = { id: "leader-1", privilegeLevel: PrivilegeLevel.Leader };
    getUserJurisdictionMock().findMany.mockResolvedValue([
      {
        id: "j1",
        userId: "leader-1",
        cityTown: "ROCHESTER",
        legDistrict: 1,
        termId: DEFAULT_ACTIVE_TERM_ID,
        createdAt: new Date(),
        createdById: "admin-1",
      },
    ]);
    prismaMock.committeeList.findMany.mockResolvedValue([
      {
        id: 1,
        cityTown: "ROCHESTER",
        legDistrict: 1,
        electionDistrict: 1,
        termId: DEFAULT_ACTIVE_TERM_ID,
        ltedWeight: null,
      },
    ]);

    const result = await loadScopedReportFormData(user);

    expect(result.committeeLists).toHaveLength(1);
    expect(result.leaderAssignments).toEqual([
      { cityTown: "ROCHESTER", legDistrict: 1 },
    ]);
    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          termId: DEFAULT_ACTIVE_TERM_ID,
        }),
        distinct: ["cityTown", "legDistrict"],
      }),
    );
  });

  it("returns every Leader assignment for the active term, sorted, town-wide included", async () => {
    const user = { id: "leader-1", privilegeLevel: PrivilegeLevel.Leader };
    const assignment = (
      id: string,
      cityTown: string,
      legDistrict: number | null,
    ) => ({
      id,
      userId: "leader-1",
      cityTown,
      legDistrict,
      termId: DEFAULT_ACTIVE_TERM_ID,
      createdAt: new Date(),
      createdById: "admin-1",
    });
    getUserJurisdictionMock().findMany.mockResolvedValue([
      assignment("j1", "ROCHESTER", 23),
      assignment("j2", "BRIGHTON", null),
      assignment("j3", "ROCHESTER", 22),
    ]);
    prismaMock.committeeList.findMany.mockResolvedValue([]);

    const result = await loadScopedReportFormData(user);

    expect(getUserJurisdictionMock().findMany).toHaveBeenCalledWith({
      where: { userId: "leader-1", termId: DEFAULT_ACTIVE_TERM_ID },
    });
    expect(result.leaderAssignments).toEqual([
      { cityTown: "BRIGHTON", legDistrict: null },
      { cityTown: "ROCHESTER", legDistrict: 22 },
      { cityTown: "ROCHESTER", legDistrict: 23 },
    ]);
  });

  it("returns no Leader assignments for a Leader with none", async () => {
    const user = { id: "leader-1", privilegeLevel: PrivilegeLevel.Leader };
    getUserJurisdictionMock().findMany.mockResolvedValue([]);

    const result = await loadScopedReportFormData(user);

    expect(result.leaderAssignments).toEqual([]);
  });

  it("returns no Leader assignments for Admin or Developer", async () => {
    for (const privilegeLevel of [
      PrivilegeLevel.Admin,
      PrivilegeLevel.Developer,
    ]) {
      const user = { id: "u-1", privilegeLevel };
      prismaMock.committeeList.findMany.mockResolvedValue([]);

      const result = await loadScopedReportFormData(user);

      expect(result.leaderAssignments).toEqual([]);
    }
    expect(getUserJurisdictionMock().findMany).not.toHaveBeenCalled();
  });

  it("loads all active-term committees for Admin", async () => {
    const user = { id: "admin-1", privilegeLevel: PrivilegeLevel.Admin };
    prismaMock.committeeList.findMany.mockResolvedValue([
      {
        id: 1,
        cityTown: "ROCHESTER",
        legDistrict: 1,
        electionDistrict: 1,
        termId: DEFAULT_ACTIVE_TERM_ID,
        ltedWeight: null,
      },
      {
        id: 2,
        cityTown: "GREECE",
        legDistrict: 1,
        electionDistrict: 1,
        termId: DEFAULT_ACTIVE_TERM_ID,
        ltedWeight: null,
      },
    ]);

    const result = await loadScopedReportFormData(user);

    expect(result.committeeLists).toHaveLength(2);
    expect(getUserJurisdictionMock().findMany).not.toHaveBeenCalled();
  });

  it("asks only for the active term's committees for Admin", async () => {
    prismaMock.committeeList.findMany.mockResolvedValue([]);

    await loadScopedReportFormData({
      id: "admin-1",
      privilegeLevel: PrivilegeLevel.Admin,
    });

    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { termId: DEFAULT_ACTIVE_TERM_ID } }),
    );
  });
});
