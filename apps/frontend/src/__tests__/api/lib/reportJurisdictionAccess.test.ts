/**
 * Tests for validateReportJurisdictionAccess (the Leader gate on report generation) and
 * findActiveTerm's active-only filter.
 */

import { PrivilegeLevel } from "@prisma/client";
import {
  findActiveTerm,
  validateReportJurisdictionAccess,
} from "~/app/api/lib/committeeValidation";
import { hasPrivilegeFor } from "~/lib/utils";
import { DEFAULT_ACTIVE_TERM_ID } from "../../utils/testUtils";
import { jurisdictionRow, prismaMock } from "../../utils/mocks";

describe("validateReportJurisdictionAccess", () => {
  it("denies a Leader with no jurisdictions in the active term", async () => {
    prismaMock.userJurisdiction.findMany.mockResolvedValue([]);

    const result = await validateReportJurisdictionAccess(
      { scope: "jurisdiction", cityTown: "ROCHESTER", legDistrict: 17 },
      "leader-1",
      PrivilegeLevel.Leader,
      "reports",
      hasPrivilegeFor,
    );

    expect(result).toEqual({ error: "No jurisdictions assigned" });
  });

  it("denies a Leader asking for a town they aren't assigned", async () => {
    prismaMock.userJurisdiction.findMany.mockResolvedValue([jurisdictionRow("ROCHESTER", 17)]);

    const result = await validateReportJurisdictionAccess(
      { scope: "jurisdiction", cityTown: "BRIGHTON", legDistrict: 17 },
      "leader-1",
      PrivilegeLevel.Leader,
      "reports",
      hasPrivilegeFor,
    );

    expect(result).toEqual({
      error: "You do not have access to the requested jurisdiction",
    });
  });

  it("allows a Leader inside their assigned jurisdiction, looked up for the active term", async () => {
    prismaMock.userJurisdiction.findMany.mockResolvedValue([jurisdictionRow("ROCHESTER", 17)]);

    const result = await validateReportJurisdictionAccess(
      { scope: "jurisdiction", cityTown: "ROCHESTER", legDistrict: 17 },
      "leader-1",
      PrivilegeLevel.Leader,
      "reports",
      hasPrivilegeFor,
    );

    expect(result).toBeNull();
    expect(prismaMock.userJurisdiction.findMany).toHaveBeenCalledWith({
      where: { userId: "leader-1", termId: DEFAULT_ACTIVE_TERM_ID },
    });
  });

  it("denies countywide to a Leader and allows it to an Admin", async () => {
    const leader = await validateReportJurisdictionAccess(
      { scope: "countywide" },
      "leader-1",
      PrivilegeLevel.Leader,
      "reports",
      hasPrivilegeFor,
    );
    const admin = await validateReportJurisdictionAccess(
      { scope: "countywide" },
      "admin-1",
      PrivilegeLevel.Admin,
      "reports",
      hasPrivilegeFor,
    );

    expect(leader).toEqual({ error: "Leaders cannot generate countywide reports" });
    expect(admin).toBeNull();
  });

  it("lets an Admin through a jurisdiction request without loading jurisdictions", async () => {
    const result = await validateReportJurisdictionAccess(
      { scope: "jurisdiction", cityTown: "BRIGHTON", legDistrict: 1 },
      "admin-1",
      PrivilegeLevel.Admin,
      "reports",
      hasPrivilegeFor,
    );

    expect(result).toBeNull();
    expect(prismaMock.userJurisdiction.findMany).not.toHaveBeenCalled();
  });
});

describe("findActiveTerm", () => {
  it("asks only for the active term", async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue(null);

    await findActiveTerm();

    expect(prismaMock.committeeTerm.findFirst).toHaveBeenCalledWith({ where: { isActive: true } });
  });
});
