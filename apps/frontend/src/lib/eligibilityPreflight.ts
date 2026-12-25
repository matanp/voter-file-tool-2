import type { CommitteeGovernanceConfig } from "@prisma/client";
import { findCommitteeAssemblyDistrict } from "@voter-file-tool/shared-prisma";
import {
  countActiveMembers,
  getGovernanceConfig,
} from "~/app/api/lib/committeeValidation";
import { findOutgoingMember } from "~/app/api/lib/replacementExitReport";
import {
  validateEligibility,
  type EligibilityWarning,
  type IneligibilityReason,
  type ValidateEligibilityResult,
} from "~/lib/eligibility";
import prisma from "~/lib/prisma";
import { personName } from "~/lib/personName";

export type EligibilityWarningState = "NONE" | "HAS_WARNINGS";

export type EligibilitySnapshot = {
  voter: {
    voterRecordId: string;
    name: string;
    homeCityTown: string | null;
    homeElectionDistrict: number | null;
    homeAssemblyDistrict: string | null;
    party: string | null;
  };
  lted: {
    cityTown: string;
    legDistrict: number;
    electionDistrict: number;
    /**
     * The committee's AD from the crosswalk row for its LTED, or null when there's no row (or
     * the AD is empty). Residency is decided by this AD alone. Filled in whether or not
     * requireAssemblyDistrictMatch is on.
     */
    assemblyDistrict: string | null;
  };
  committee: {
    activeMemberCount: number;
    maxSeatsPerLted: number;
  };
  warningState: EligibilityWarningState;
};

export type EligibilityPreflightResponse = {
  eligible: boolean;
  hardStops: IneligibilityReason[];
  warnings: EligibilityWarning[];
  snapshot: EligibilitySnapshot;
};

type CommitteeListLted = {
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
};

type VoterDisplayFields = {
  firstName: string | null;
  middleInitial: string | null;
  lastName: string | null;
  suffixName: string | null;
  city: string | null;
  electionDistrict: number | null;
  stateAssmblyDistrict: string | null;
  party: string | null;
};

/** Assembles the eligibility preflight snapshot from already-fetched inputs. */
export function buildEligibilitySnapshot(
  voterRecordId: string,
  committeeList: CommitteeListLted,
  committeeAssemblyDistrict: string | null,
  voter: VoterDisplayFields | null,
  governanceConfig: CommitteeGovernanceConfig,
  activeMemberCount: number,
  result: Pick<ValidateEligibilityResult, "warnings">,
): EligibilitySnapshot {
  return {
    voter: {
      voterRecordId,
      name: voter ? personName(voter, voterRecordId) : voterRecordId,
      homeCityTown: voter?.city ?? null,
      homeElectionDistrict: voter?.electionDistrict ?? null,
      homeAssemblyDistrict: voter?.stateAssmblyDistrict ?? null,
      party: voter?.party ?? null,
    },
    lted: {
      cityTown: committeeList.cityTown,
      legDistrict: committeeList.legDistrict,
      electionDistrict: committeeList.electionDistrict,
      assemblyDistrict: committeeAssemblyDistrict,
    },
    committee: {
      activeMemberCount,
      maxSeatsPerLted: governanceConfig.maxSeatsPerLted,
    },
    warningState: result.warnings.length > 0 ? "HAS_WARNINGS" : "NONE",
  };
}

/**
 * Runs eligibility validation once and returns the preflight payload with snapshot.
 *
 * `removeMemberId` is the voter the candidate would replace, if any. One who isn't an active member
 * here, or who is the candidate, makes this a plain add; the response doesn't say so. The
 * snapshot's `activeMemberCount` always includes them: they stay seated until an Admin accepts.
 */
export async function runEligibilityPreflight(
  voterRecordId: string,
  committeeListId: number,
  activeTermId: string,
  committeeList: CommitteeListLted,
  removeMemberId: string | null,
): Promise<EligibilityPreflightResponse> {
  const [governanceConfig, activeMemberCount, outgoing] = await Promise.all([
    getGovernanceConfig(),
    countActiveMembers(committeeListId, activeTermId),
    removeMemberId !== null && removeMemberId !== voterRecordId
      ? findOutgoingMember(removeMemberId, committeeListId, activeTermId)
      : null,
  ]);

  const result = await validateEligibility(
    voterRecordId,
    committeeListId,
    activeTermId,
    outgoing?.id ?? null,
    { prefetched: { config: governanceConfig } },
  );

  const [voter, committeeAssemblyDistrict] = await Promise.all([
    prisma.voterRecord.findUnique({
      where: { VRCNUM: voterRecordId },
      select: {
        firstName: true,
        middleInitial: true,
        lastName: true,
        suffixName: true,
        city: true,
        electionDistrict: true,
        stateAssmblyDistrict: true,
        party: true,
      },
    }),
    findCommitteeAssemblyDistrict(prisma, committeeList),
  ]);

  return {
    eligible: result.eligible,
    hardStops: result.hardStops,
    warnings: result.warnings,
    snapshot: buildEligibilitySnapshot(
      voterRecordId,
      committeeList,
      committeeAssemblyDistrict,
      voter,
      governanceConfig,
      activeMemberCount,
      result,
    ),
  };
}
