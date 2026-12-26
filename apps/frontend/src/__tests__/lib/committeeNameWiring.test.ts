/** The name parts reach each place that builds a name from a query's rows. */
import type { CommitteeGovernanceConfig } from "@prisma/client";

import { flagMemberName } from "~/app/admin/eligibility-flags/eligibilityFlagModel";
import { toPetitionOutcomeContext } from "~/app/api/lib/petitionOutcomes";
import { buildEligibilitySnapshot } from "~/lib/eligibilityPreflight";
import { buildFlag } from "../utils/eligibilityFlagFixtures";

const NAME = {
  firstName: "Alex",
  middleInitial: "Q",
  lastName: "Sample",
  suffixName: "JR",
};

it("an eligibility flag names the member in full", () => {
  const flag = buildFlag();
  const voterRecord = { ...flag.membership.voterRecord!, ...NAME };
  expect(
    flagMemberName({ ...flag, membership: { ...flag.membership, voterRecord } }),
  ).toBe("Alex Q Sample JR");
});

it("an eligibility check names the voter in full", () => {
  const snapshot = buildEligibilitySnapshot(
    "V1",
    { cityTown: "GREECE", legDistrict: 1, electionDistrict: 1 },
    null,
    {
      ...NAME,
      city: null,
      electionDistrict: null,
      stateAssmblyDistrict: null,
      party: null,
    },
    { maxSeatsPerLted: 4 } as CommitteeGovernanceConfig,
    0,
    { warnings: [] },
  );
  expect(snapshot.voter.name).toBe("Alex Q Sample JR");
});

it("a petition outcome carries every part of the candidate's name", () => {
  const outcome = toPetitionOutcomeContext({
    id: "m1",
    voterRecordId: "V1",
    voterRecord: { VRCNUM: "V1", ...NAME },
    seatNumber: null,
    petitionSeatNumber: 1,
    status: "PETITIONED_LOST",
    petitionPrimaryDate: null,
    petitionVoteCount: null,
  });
  expect(outcome.voter).toEqual({ VRCNUM: "V1", ...NAME });
});
