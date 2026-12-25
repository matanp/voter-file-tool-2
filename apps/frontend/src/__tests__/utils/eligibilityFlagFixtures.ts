import type {
  EligibilityFlagListItem,
  EligibilityFlagsResponse,
} from "~/app/admin/eligibility-flags/eligibilityFlagModel";

type FlagOverrides = Partial<Omit<EligibilityFlagListItem, "membership">> & {
  membership?: Partial<EligibilityFlagListItem["membership"]>;
};

/** A pending party flag for Jane Doe, seat 3 in Rochester LD 1 ED 4. */
export function buildFlag({
  membership,
  ...overrides
}: FlagOverrides = {}): EligibilityFlagListItem {
  return {
    id: "flag-1",
    reason: "PARTY_MISMATCH",
    status: "PENDING",
    details: { expectedPartyCode: "DEM", voterPartyCode: "REP" },
    createdAt: "2026-02-20T15:00:00.000Z",
    reviewedAt: null,
    reviewedBy: null,
    ...overrides,
    membership: {
      id: "membership-1",
      status: "ACTIVE",
      seatNumber: 3,
      voterRecordId: "V1",
      committeeListId: 1,
      voterRecord: {
        VRCNUM: "V1",
        firstName: "Jane",
        middleInitial: null,
        lastName: "Doe",
        suffixName: null,
        party: "REP",
        stateAssmblyDistrict: "135",
      },
      committeeList: {
        cityTown: "ROCHESTER",
        legDistrict: 1,
        electionDistrict: 4,
      },
      ...membership,
    },
  };
}

/** A flag for another member of the same committee. */
export function buildFlagFor(
  id: string,
  firstName: string,
  overrides: FlagOverrides = {},
): EligibilityFlagListItem {
  return buildFlag({
    id,
    ...overrides,
    membership: {
      id: `membership-${id}`,
      voterRecordId: `V-${id}`,
      voterRecord: {
        VRCNUM: `V-${id}`,
        firstName,
        middleInitial: null,
        lastName: "Roe",
        suffixName: null,
        party: "REP",
        stateAssmblyDistrict: "135",
      },
      ...overrides.membership,
    },
  });
}

export function buildResponse(
  flags: EligibilityFlagListItem[],
  overrides: Partial<EligibilityFlagsResponse> = {},
): EligibilityFlagsResponse {
  const committees = new Map<
    number,
    EligibilityFlagsResponse["committees"][number]
  >();
  for (const { membership } of flags) {
    const entry = committees.get(membership.committeeListId) ?? {
      committeeListId: membership.committeeListId,
      ...membership.committeeList,
      count: 0,
    };
    entry.count++;
    committees.set(membership.committeeListId, entry);
  }
  return {
    flags,
    total: flags.length,
    missingCommitteeDistrictCount: 0,
    statusCounts: {
      PENDING: flags.length,
      CONFIRMED: 0,
      DISMISSED: 0,
      RESOLVED_BY_RESCAN: 0,
    },
    committees: [...committees.values()],
    areas: [...committees.values()].map(({ cityTown, legDistrict }) => ({
      cityTown,
      legDistrict,
    })),
    ...overrides,
  };
}
