/**
 * Unit tests for buildEligibilitySnapshot (the preflight panel's data).
 */

import { buildEligibilitySnapshot } from "~/lib/eligibilityPreflight";
import { createMockGovernanceConfig } from "../utils/testUtils";

const lted = { cityTown: "ROCHESTER", legDistrict: 17, electionDistrict: 3 };
const config = createMockGovernanceConfig({ maxSeatsPerLted: 4 });

describe("buildEligibilitySnapshot", () => {
  it("maps the voter's home fields, the committee's LTED and AD, and the seat count", () => {
    const snapshot = buildEligibilitySnapshot(
      "NY000001",
      lted,
      "136",
      {
        firstName: "Ada",
        middleInitial: null,
        lastName: "Lovelace",
        suffixName: null,
        city: "ROCHESTER",
        electionDistrict: 3,
        stateAssmblyDistrict: "136",
        party: "DEM",
      },
      config,
      2,
      { warnings: [] },
    );

    expect(snapshot).toEqual({
      voter: {
        voterRecordId: "NY000001",
        name: "Ada Lovelace",
        homeCityTown: "ROCHESTER",
        homeElectionDistrict: 3,
        homeAssemblyDistrict: "136",
        party: "DEM",
      },
      lted: { ...lted, assemblyDistrict: "136" },
      committee: { activeMemberCount: 2, maxSeatsPerLted: 4 },
      warningState: "NONE",
    });
  });

  it("falls back to the voter id and nulls when the voter record is missing", () => {
    const snapshot = buildEligibilitySnapshot(
      "NY000002",
      lted,
      null,
      null,
      config,
      0,
      { warnings: [] },
    );

    expect(snapshot.voter).toEqual({
      voterRecordId: "NY000002",
      name: "NY000002",
      homeCityTown: null,
      homeElectionDistrict: null,
      homeAssemblyDistrict: null,
      party: null,
    });
    expect(snapshot.lted.assemblyDistrict).toBeNull();
  });

  it("uses whichever name part exists, without stray spaces", () => {
    const voter = {
      firstName: null,
      middleInitial: null,
      lastName: "Hopper",
      suffixName: null,
      city: null,
      electionDistrict: null,
      stateAssmblyDistrict: null,
      party: null,
    };

    const snapshot = buildEligibilitySnapshot("NY000003", lted, null, voter, config, 0, {
      warnings: [],
    });

    expect(snapshot.voter.name).toBe("Hopper");
  });

  it("sets warningState to HAS_WARNINGS when there is any warning", () => {
    const snapshot = buildEligibilitySnapshot("NY000004", lted, null, null, config, 0, {
      warnings: [{ code: "RECENT_RESIGNATION", message: "resigned" }],
    });

    expect(snapshot.warningState).toBe("HAS_WARNINGS");
  });
});
