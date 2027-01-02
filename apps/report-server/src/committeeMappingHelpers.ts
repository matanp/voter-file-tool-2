import type { Seat, VoterRecord } from '@prisma/client';
import { Prisma } from '@prisma/client';
import type {
  CalendarDate,
  CommitteeWithMembers,
  EnrichedPartialVoterRecordAPI,
} from '@voter-file-tool/shared-validators';
import {
  calendarDateFromDb,
  convertPrismaVoterRecordToAPI,
  applyCompoundFields,
  formatVoterName,
} from '@voter-file-tool/shared-validators';
import {
  computeDesignationWeight as computeDesignationWeightCore,
  type DesignationWeightResult,
} from '@voter-file-tool/shared-prisma';
import { prisma } from './lib/prisma';
import { resolveMemberContact } from './memberContact';

export type { CommitteeWithMembers };

export type CommitteeWithMembersAndSeats = CommitteeWithMembers & {
  seats?: Seat[];
};

export type CommitteeReportStructure = {
  cityTown: string;
  legDistrict: number;
  committees: Record<string, EnrichedPartialVoterRecordAPI[]>;
};

/**
 * Converts a voter record to a committee member with compound fields
 * @param voter - Database voter record
 * @returns Member data with compound name and address fields
 */
export const mapVoterRecordToMember = (
  voter: VoterRecord
): EnrichedPartialVoterRecordAPI => {
  // Convert Prisma record to API format first
  const apiRecord = convertPrismaVoterRecordToAPI(voter);
  // Apply compound fields (name and address)
  return applyCompoundFields(apiRecord);
};

/**
 * Transforms committee data into report structure
 * @param committees - Database committees with active memberships
 * @returns Grouped committee data by location and election district
 */
export const mapCommitteesToReportShape = (
  committees: CommitteeWithMembers[]
): CommitteeReportStructure[] => {
  const groupMap = new Map<string, CommitteeReportStructure>();

  for (const committee of committees) {
    const groupKey = `${committee.cityTown}|${committee.legDistrict}`;

    let group = groupMap.get(groupKey);
    if (!group) {
      group = {
        cityTown: committee.cityTown,
        legDistrict: committee.legDistrict,
        committees: {},
      };
      groupMap.set(groupKey, group);
    }

    const members =
      committee.memberships?.map((membership) =>
        mapVoterRecordToMember({
          ...membership.voterRecord,
          ...resolveMemberContact(membership),
        }),
      ) ?? [];
    const electionDistrictKey = String(committee.electionDistrict);

    if (!group.committees[electionDistrictKey]) {
      group.committees[electionDistrictKey] = [];
    }
    group.committees[electionDistrictKey]?.push(...members);
  }

  // Convert Map values to array and cleanup: drop empty EDs and then drop groups with no EDs
  return Array.from(groupMap.values())
    .map((group) => ({
      ...group,
      committees: Object.fromEntries(
        Object.entries(group.committees).filter(
          ([, members]) => members.length > 0
        )
      ),
    }))
    .filter((group) => Object.keys(group.committees).length > 0);
};

/**
 * Fetches the active CommitteeTerm ID (SRS §5.1).
 */
async function getActiveTermId(): Promise<string> {
  const term = await prisma.committeeTerm.findFirst({
    where: { isActive: true },
  });
  if (!term) throw new Error('No active CommitteeTerm — create one in Admin > Terms');
  return term.id;
}

/**
 * Retrieves all committee data with active memberships from the database.
 * Filters by active term (SRS §5.1).
 * @returns Committee records with included member data
 */
export async function fetchCommitteeData(): Promise<CommitteeWithMembers[]> {
  try {
    const activeTermId = await getActiveTermId();

    const committees = await prisma.committeeList.findMany({
      where: { termId: activeTermId },
      include: {
        memberships: {
          where: {
            termId: activeTermId,
            status: 'ACTIVE',
          },
          include: {
            voterRecord: true,
          },
        },
      },
    });

    return committees;
  } catch (error) {
    console.error('Error fetching committee data:', error);
    if (error instanceof Error) {
      // Preserve the original stack trace by rethrowing the original error
      // with additional context in the message
      const enhancedError = new Error(
        `Failed to fetch committee data: ${error.message}`,
        { cause: error }
      );
      enhancedError.stack = error.stack;
      throw enhancedError;
    }
    throw new Error('Failed to fetch committee data: Unknown error');
  }
}

/**
 * Fetches committee roster data with optional jurisdiction scope filtering.
 * Used by the leader-safe committee roster report flow (Ticket 4.7).
 */
export async function fetchCommitteeRosterData(
  scope: 'jurisdiction' | 'countywide',
  cityTown?: string,
  legDistrict?: number,
): Promise<CommitteeWithMembers[]> {
  const activeTermId = await getActiveTermId();

  const where: Prisma.CommitteeListWhereInput = {
    termId: activeTermId,
  };

  if (scope === 'jurisdiction') {
    if (cityTown == null || cityTown === '') {
      throw new Error('cityTown is required when scope is jurisdiction');
    }
    where.cityTown = cityTown;
    if (legDistrict != null) {
      where.legDistrict = legDistrict;
    }
  }

  return prisma.committeeList.findMany({
    where,
    include: {
      memberships: {
        where: {
          termId: activeTermId,
          status: 'ACTIVE',
        },
        include: {
          voterRecord: true,
        },
      },
    },
    orderBy: [
      { cityTown: 'asc' },
      { legDistrict: 'asc' },
      { electionDistrict: 'asc' },
    ],
  });
}

/**
 * Fetches committee data for sign-in sheet reports.
 * Filters by scope and jurisdiction; returns committees sorted by cityTown, legDistrict, electionDistrict.
 * @param scope - 'jurisdiction' (requires cityTown) or 'countywide'
 * @param cityTown - Required when scope is jurisdiction
 * @param legDistrict - Optional filter for Rochester LD
 * @returns Committee records with active memberships
 */
export async function fetchSignInSheetData(
  scope: 'jurisdiction' | 'countywide',
  cityTown?: string,
  legDistrict?: number,
): Promise<CommitteeWithMembers[]> {
  const activeTermId = await getActiveTermId();

  const where: Prisma.CommitteeListWhereInput = {
    termId: activeTermId,
  };

  if (scope === 'jurisdiction') {
    if (cityTown == null || cityTown === '') {
      throw new Error('cityTown is required when scope is jurisdiction');
    }
    where.cityTown = cityTown;
    if (legDistrict != null) {
      where.legDistrict = legDistrict;
    }
  }

  const committees = await prisma.committeeList.findMany({
    where,
    include: {
      memberships: {
        where: {
          termId: activeTermId,
          status: 'ACTIVE',
        },
        include: {
          voterRecord: true,
        },
      },
    },
    orderBy: [
      { cityTown: 'asc' },
      { legDistrict: 'asc' },
      { electionDistrict: 'asc' },
    ],
  });

  return committees;
}

/**
 * Finds when the BOE data in the app was last loaded: the `completedAt` of the
 * latest completed, non-deleted voter import, or null if there is none.
 */
export async function fetchLatestVoterImportCompletedAt(): Promise<Date | null> {
  const latestImport = await prisma.report.findFirst({
    where: {
      ReportType: 'VoterImport',
      status: 'COMPLETED',
      deleted: false,
      completedAt: { not: null },
    },
    orderBy: { completedAt: 'desc' },
    select: { completedAt: true },
  });
  return latestImport?.completedAt ?? null;
}

// ---------------------------------------------------------------------------
// SRS 2.7 — Designation-weight helpers for report generation (§3.3/§3.4)
// ---------------------------------------------------------------------------

/** The shared weight engine's result, plus what identifies the committee. */
export type DesignationWeightSummary = DesignationWeightResult & {
  committeeListId: number;
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
  /** The committee's LTED weight: the weight of each seat. Null until known. */
  ltedWeight: number | null;
};

/**
 * Computes designation-weight breakdown for a single committee.
 * Designed for batch use in report generation — accepts pre-fetched data
 * to avoid N+1 queries. Pass only active memberships: each one counts as holding its seat.
 */
export function computeDesignationWeight(
  committee: CommitteeWithMembersAndSeats,
): DesignationWeightSummary {
  const core = computeDesignationWeightCore({
    seats: committee.seats ?? [],
    memberships: committee.memberships ?? [],
    context: { committeeListId: committee.id, termId: committee.termId },
  });

  return {
    committeeListId: committee.id,
    cityTown: committee.cityTown,
    legDistrict: committee.legDistrict,
    electionDistrict: committee.electionDistrict,
    ltedWeight:
      committee.ltedWeight != null
        ? new Prisma.Decimal(committee.ltedWeight).toNumber()
        : null,
    ...core,
  };
}

/**
 * Fetches committees with seats and active memberships,
 * then computes designation weight for each.
 * Use in report generation for §3.3/§3.4.
 * @param scope - 'jurisdiction' (requires cityTown) or 'countywide'; if omitted, returns all
 * @param cityTown - Required when scope is jurisdiction
 * @param legDistrict - Optional filter for Rochester LD
 * @returns Sorted by cityTown → legDistrict → electionDistrict
 */
export async function fetchDesignationWeights(
  scope?: 'jurisdiction' | 'countywide',
  cityTown?: string,
  legDistrict?: number,
): Promise<DesignationWeightSummary[]> {
  const activeTermId = await getActiveTermId();

  const where: Prisma.CommitteeListWhereInput = {
    termId: activeTermId,
  };

  if (scope === 'jurisdiction') {
    if (cityTown == null || cityTown === '') {
      throw new Error('cityTown is required when scope is jurisdiction');
    }
    where.cityTown = cityTown;
    if (legDistrict != null) {
      where.legDistrict = legDistrict;
    }
  }

  const committees = await prisma.committeeList.findMany({
    where,
    include: {
      memberships: {
        where: { termId: activeTermId, status: 'ACTIVE' },
        include: { voterRecord: true },
      },
      seats: { orderBy: { seatNumber: 'asc' } },
    },
    orderBy: [
      { cityTown: 'asc' },
      { legDistrict: 'asc' },
      { electionDistrict: 'asc' },
    ],
  });

  return committees.map(computeDesignationWeight);
}

// ---------------------------------------------------------------------------
// SRS 3.4 — Vacancy, Changes, and Petition Outcomes report data fetchers
// ---------------------------------------------------------------------------

export type VacancyReportRow = {
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
  totalSeats: number;
  filledSeats: number;
  vacantSeats: number;
  petitionedSeats: number;
  vacantPetitionedSeats: number;
  nonPetitionedSeats: number;
};

/**
 * Fetches vacancy data for committees. Compares maxSeatsPerLted to active membership count.
 */
export async function fetchVacancyData(
  scope: 'jurisdiction' | 'countywide',
  vacancyFilter: 'all' | 'vacantOnly',
  cityTown?: string,
  legDistrict?: number,
): Promise<VacancyReportRow[]> {
  const activeTermId = await getActiveTermId();
  const config = await prisma.committeeGovernanceConfig.findFirst();
  const maxSeatsPerLted = config?.maxSeatsPerLted ?? 4;

  const where: Prisma.CommitteeListWhereInput = {
    termId: activeTermId,
  };
  if (scope === 'jurisdiction') {
    if (cityTown == null || cityTown === '') {
      throw new Error('cityTown is required when scope is jurisdiction');
    }
    where.cityTown = cityTown;
    if (legDistrict != null) {
      where.legDistrict = legDistrict;
    }
  }

  const committees = await prisma.committeeList.findMany({
    where,
    include: {
      seats: { orderBy: { seatNumber: 'asc' } },
      memberships: {
        where: { termId: activeTermId, status: 'ACTIVE' },
        include: { voterRecord: true },
      },
    },
    orderBy: [
      { cityTown: 'asc' },
      { legDistrict: 'asc' },
      { electionDistrict: 'asc' },
    ],
  });

  const rows: VacancyReportRow[] = [];

  for (const cl of committees) {
    const seats = cl.seats ?? [];
    const activeMemberships = cl.memberships ?? [];
    const filledSeats = activeMemberships.filter((m) => m.seatNumber != null).length;
    const totalSeats = maxSeatsPerLted;
    const vacantSeats = totalSeats - filledSeats;

    const petitionedSeats = seats.filter((s) => s.isPetitioned).length;
    const occupiedPetitionedSeats = activeMemberships.filter(
      (m) => m.seatNumber != null && seats.some((s) => s.seatNumber === m.seatNumber && s.isPetitioned),
    ).length;
    const vacantPetitionedSeats = petitionedSeats - occupiedPetitionedSeats;
    const nonPetitionedSeats = totalSeats - petitionedSeats;

    if (vacancyFilter === 'vacantOnly' && vacantSeats === 0) continue;

    rows.push({
      cityTown: cl.cityTown,
      legDistrict: cl.legDistrict,
      electionDistrict: cl.electionDistrict,
      totalSeats,
      filledSeats,
      vacantSeats,
      petitionedSeats,
      vacantPetitionedSeats,
      nonPetitionedSeats,
    });
  }

  return rows;
}

export type ChangesReportRow = {
  memberName: string;
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
  changeType: 'Added' | 'Resigned' | 'Removed' | 'Confirmed' | 'Petition Won' | 'Petition Lost';
  changeDate: CalendarDate;
  details: string;
};

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

type InclusiveDateOnlyRange = {
  fromInclusive: Date;
  toExclusive: Date;
};

/** Parses YYYY-MM-DD inputs as UTC calendar days for half-open date-range queries. */
function parseInclusiveDateOnlyRange(
  dateFrom: string,
  dateTo: string,
): InclusiveDateOnlyRange {
  const fromMatch = DATE_ONLY_PATTERN.exec(dateFrom);
  const toMatch = DATE_ONLY_PATTERN.exec(dateTo);
  if (!fromMatch || !toMatch) {
    throw new Error('Invalid dateFrom or dateTo');
  }

  // Strict date-only parsing: report forms submit YYYY-MM-DD, not datetimes.
  const fromInclusive = new Date(
    Date.UTC(Number(fromMatch[1]), Number(fromMatch[2]) - 1, Number(fromMatch[3])),
  );
  const toInclusive = new Date(
    Date.UTC(Number(toMatch[1]), Number(toMatch[2]) - 1, Number(toMatch[3])),
  );

  // Compare inclusive calendar endpoints before adding a day for the exclusive upper bound.
  if (fromInclusive > toInclusive) {
    throw new Error('dateFrom must be <= dateTo');
  }

  const toExclusive = new Date(
    Date.UTC(Number(toMatch[1]), Number(toMatch[2]) - 1, Number(toMatch[3]) + 1),
  );

  return { fromInclusive, toExclusive };
}

export type FetchChangesOptions = {
  /**
   * Petition results are Admin-only (leader-petition-visibility/01). Unless
   * this is `true`, a petition win is reported as a plain "Added" with no vote
   * count, and petition losses/ties are omitted. The frontend sets it from the
   * requester's actual privilege; absent means hidden (fail closed).
   */
  includePetitionOutcomes?: boolean;
};

/**
 * Fetches committee membership changes within a date range.
 */
export async function fetchChangesData(
  scope: 'jurisdiction' | 'countywide',
  dateFrom: string,
  dateTo: string,
  cityTown?: string,
  legDistrict?: number,
  options: FetchChangesOptions = {},
): Promise<ChangesReportRow[]> {
  const includePetitionOutcomes = options.includePetitionOutcomes === true;
  const activeTermId = await getActiveTermId();
  const { fromInclusive, toExclusive } = parseInclusiveDateOnlyRange(dateFrom, dateTo);

  const rows: ChangesReportRow[] = [];

  const membershipWhere: Prisma.CommitteeMembershipWhereInput = {
    termId: activeTermId,
    OR: [
      { activatedAt: { gte: fromInclusive, lt: toExclusive } },
      { resignedAt: { gte: fromInclusive, lt: toExclusive } },
      { removedAt: { gte: fromInclusive, lt: toExclusive } },
      { confirmedAt: { gte: fromInclusive, lt: toExclusive } },
      { petitionPrimaryDate: { gte: fromInclusive, lt: toExclusive } },
    ],
  };

  const memberships = await prisma.committeeMembership.findMany({
    where: membershipWhere,
    include: {
      voterRecord: true,
      committeeList: {
        include: { seats: { where: { petitionOutcomeRecordedAt: { not: null } } } },
      },
    },
  });

  const committeeWhere: Prisma.CommitteeListWhereInput = {};
  if (scope === 'jurisdiction') {
    if (cityTown == null || cityTown === '') {
      throw new Error('cityTown is required when scope is jurisdiction');
    }
    committeeWhere.cityTown = cityTown;
    if (legDistrict != null) {
      committeeWhere.legDistrict = legDistrict;
    }
  }

  for (const m of memberships) {
    const cl = m.committeeList;
    if (scope === 'jurisdiction') {
      if (cl.cityTown !== cityTown) continue;
      if (legDistrict != null && cl.legDistrict !== legDistrict) continue;
    }

    const name = formatVoterName(m.voterRecord) || m.voterRecord.VRCNUM;
    const cityTownVal = cl.cityTown;
    const legDistrictVal = cl.legDistrict;
    const electionDistrict = cl.electionDistrict;

    const candidates: { changeType: ChangesReportRow['changeType']; changeDate: Date; details: string }[] = [];

    // A sitting member who wins keeps their earlier activatedAt, so their win is dated by the primary.
    const wonSeat = m.membershipType === 'PETITIONED'
      ? cl.seats.find((s) => s.seatNumber === m.petitionSeatNumber)
      : undefined;
    const wonWhileSitting =
      !!m.activatedAt &&
      !!wonSeat?.petitionOutcomeRecordedAt &&
      m.activatedAt < wonSeat.petitionOutcomeRecordedAt;
    if (
      includePetitionOutcomes &&
      wonWhileSitting &&
      m.petitionPrimaryDate &&
      m.petitionPrimaryDate >= fromInclusive &&
      m.petitionPrimaryDate < toExclusive
    ) {
      candidates.push({
        changeType: 'Petition Won',
        changeDate: m.petitionPrimaryDate,
        details: m.petitionVoteCount != null ? `${m.petitionVoteCount} votes` : '',
      });
    }

    if (m.activatedAt && m.activatedAt >= fromInclusive && m.activatedAt < toExclusive) {
      const changeType: ChangesReportRow['changeType'] =
        includePetitionOutcomes && m.membershipType === 'PETITIONED' && !wonWhileSitting
          ? 'Petition Won'
          : 'Added';
      candidates.push({
        changeType,
        changeDate: m.activatedAt,
        details: changeType === 'Petition Won' && m.petitionVoteCount != null
          ? `${m.petitionVoteCount} votes`
          : '',
      });
    }
    if (m.resignedAt && m.resignedAt >= fromInclusive && m.resignedAt < toExclusive) {
      const details = m.resignationMethod ? `Method: ${m.resignationMethod}` : '';
      candidates.push({ changeType: 'Resigned', changeDate: m.resignedAt, details });
    }
    if (m.removedAt && m.removedAt >= fromInclusive && m.removedAt < toExclusive) {
      const details = [m.removalReason, m.removalNotes].filter(Boolean).join(' — ') || '';
      candidates.push({ changeType: 'Removed', changeDate: m.removedAt, details });
    }
    if (m.confirmedAt && m.confirmedAt >= fromInclusive && m.confirmedAt < toExclusive) {
      candidates.push({ changeType: 'Confirmed', changeDate: m.confirmedAt, details: '' });
    }
    if (
      includePetitionOutcomes &&
      (m.status === 'PETITIONED_LOST' || m.status === 'PETITIONED_TIE') &&
      m.petitionPrimaryDate &&
      m.petitionPrimaryDate >= fromInclusive &&
      m.petitionPrimaryDate < toExclusive
    ) {
      const details = [
        m.status === 'PETITIONED_TIE' && 'Tie',
        m.petitionVoteCount != null && `${m.petitionVoteCount} votes`,
      ].filter(Boolean).join(', ');
      candidates.push({
        changeType: 'Petition Lost',
        changeDate: m.petitionPrimaryDate,
        details,
      });
    }

    for (const c of candidates) {
      rows.push({
        memberName: name,
        cityTown: cityTownVal,
        legDistrict: legDistrictVal,
        electionDistrict,
        changeType: c.changeType,
        changeDate: calendarDateFromDb(c.changeDate),
        details: c.details,
      });
    }
  }

  rows.sort((a, b) => (b.changeDate === a.changeDate ? 0 : b.changeDate > a.changeDate ? 1 : -1));
  return rows;
}

export type PetitionOutcomeRow = {
  committeeListId: number;
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
  /** Null for a candidate who won no seat. */
  seatNumber: number | null;
  candidateName: string;
  voteCount: number | null;
  outcome: 'Won' | 'Unopposed' | 'Lost' | 'Tie';
  primaryDate: CalendarDate | null;
};

/**
 * Maps MembershipStatus to a human-readable outcome label. A primary is for all
 * the committee's seats, so it had one or it didn't.
 */
export function getPetitionOutcomeLabel(
  status: string,
  membershipType: string | null,
  hadPrimary: boolean,
): 'Won' | 'Unopposed' | 'Lost' | 'Tie' {
  if (status === 'PETITIONED_LOST') return 'Lost';
  if (status === 'PETITIONED_TIE') return 'Tie';
  if (status === 'ACTIVE' && membershipType === 'PETITIONED') {
    return hadPrimary ? 'Won' : 'Unopposed';
  }
  return 'Lost';
}

/**
 * The committees whose latest petition result was a contested primary. Read from the recorded
 * result, because someone who lost can be appointed later and stop being a losing candidate.
 */
async function fetchCommitteesWithPrimary(committeeListIds: number[]): Promise<Set<number>> {
  const results = await prisma.auditLog.findMany({
    where: {
      entityType: 'CommitteeList',
      entityId: { in: committeeListIds.map(String) },
      action: 'PETITION_RECORDED',
    },
    orderBy: { timestamp: 'asc' },
    select: { entityId: true, metadata: true },
  });
  const contested = new Map<number, boolean>();
  for (const { entityId, metadata } of results) {
    const outcomes = (metadata as { candidateOutcomes?: { outcome: string }[] } | null)
      ?.candidateOutcomes;
    contested.set(Number(entityId), outcomes?.some((c) => c.outcome !== 'UNOPPOSED') ?? false);
  }
  return new Set([...contested].filter(([, isContested]) => isContested).map(([id]) => id));
}

/**
 * Fetches petition outcome data for report generation.
 */
export async function fetchPetitionOutcomesData(
  scope: 'jurisdiction' | 'countywide',
  cityTown?: string,
  legDistrict?: number,
): Promise<PetitionOutcomeRow[]> {
  const activeTermId = await getActiveTermId();

  const committeeWhere: Prisma.CommitteeListWhereInput = {
    termId: activeTermId,
  };
  if (scope === 'jurisdiction') {
    if (cityTown == null || cityTown === '') {
      throw new Error('cityTown is required when scope is jurisdiction');
    }
    committeeWhere.cityTown = cityTown;
    if (legDistrict != null) {
      committeeWhere.legDistrict = legDistrict;
    }
  }

  const memberships = await prisma.committeeMembership.findMany({
    where: {
      termId: activeTermId,
      membershipType: 'PETITIONED',
      petitionSeatNumber: { not: null },
    },
    include: {
      voterRecord: true,
      committeeList: true,
    },
  });

  const petBySeat = new Map<string, (typeof memberships)[0][]>();
  for (const m of memberships) {
    if (m.petitionSeatNumber == null) continue;
    const cl = m.committeeList;
    if (scope === 'jurisdiction') {
      if (cl.cityTown !== cityTown) continue;
      if (legDistrict != null && cl.legDistrict !== legDistrict) continue;
    }
    const key = `${cl.id}|${m.termId}|${m.petitionSeatNumber}`;
    const list = petBySeat.get(key) ?? [];
    list.push(m);
    petBySeat.set(key, list);
  }

  const lostOrTie = await prisma.committeeMembership.findMany({
    where: {
      termId: activeTermId,
      membershipType: 'PETITIONED',
      status: { in: ['PETITIONED_LOST', 'PETITIONED_TIE'] },
    },
    include: {
      voterRecord: true,
      committeeList: true,
    },
  });

  // A candidate who lost or tied ran for no seat in particular, so they have no petitionSeatNumber.
  for (const m of lostOrTie) {
    const cl = m.committeeList;
    if (scope === 'jurisdiction') {
      if (cl.cityTown !== cityTown) continue;
      if (legDistrict != null && cl.legDistrict !== legDistrict) continue;
    }
    const key = `${cl.id}|${m.termId}|${m.petitionSeatNumber}`;
    const list = petBySeat.get(key) ?? [];
    list.push(m);
    petBySeat.set(key, list);
  }

  const committeesWithPrimary = await fetchCommitteesWithPrimary([
    ...new Set([...petBySeat.values()].flat().map((m) => m.committeeList.id)),
  ]);
  const rows: PetitionOutcomeRow[] = [];

  for (const [, candidates] of petBySeat) {
    if (candidates.length === 0) continue;
    const first = candidates[0];
    const cl = first.committeeList;

    for (const m of candidates) {
      const name = formatVoterName(m.voterRecord) || m.voterRecord.VRCNUM;
      const outcome = getPetitionOutcomeLabel(m.status, m.membershipType ?? null, committeesWithPrimary.has(cl.id));
      rows.push({
        committeeListId: cl.id,
        cityTown: cl.cityTown,
        legDistrict: cl.legDistrict,
        electionDistrict: cl.electionDistrict,
        seatNumber: m.petitionSeatNumber,
        candidateName: name,
        voteCount: m.petitionVoteCount,
        outcome,
        primaryDate: m.petitionPrimaryDate ? calendarDateFromDb(m.petitionPrimaryDate) : null,
      });
    }
  }

  rows.sort((a, b) => {
    if (a.cityTown !== b.cityTown) return a.cityTown.localeCompare(b.cityTown);
    if (a.legDistrict !== b.legDistrict) return a.legDistrict - b.legDistrict;
    if (a.electionDistrict !== b.electionDistrict) return a.electionDistrict - b.electionDistrict;
    return (a.seatNumber ?? Infinity) === (b.seatNumber ?? Infinity)
      ? 0
      : (a.seatNumber ?? Infinity) - (b.seatNumber ?? Infinity);
  });

  return rows;
}
