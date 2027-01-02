import {
  computeDesignationWeight,
  fetchCommitteeData,
  fetchCommitteeRosterData,
  fetchSignInSheetData,
  fetchLatestVoterImportCompletedAt,
  fetchDesignationWeights,
  fetchVacancyData,
  fetchChangesData,
  fetchPetitionOutcomesData,
  getPetitionOutcomeLabel,
  mapCommitteesToReportShape,
  type CommitteeWithMembers,
  type CommitteeWithMembersAndSeats,
} from '../committeeMappingHelpers';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

jest.mock('../lib/prisma', () => ({
  prisma: {
    committeeTerm: {
      findFirst: jest.fn(),
    },
    committeeList: {
      findMany: jest.fn(),
    },
    committeeGovernanceConfig: {
      findFirst: jest.fn(),
    },
    committeeMembership: {
      findMany: jest.fn(),
    },
    auditLog: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    report: {
      findFirst: jest.fn(),
    },
  },
}));

type MockPrisma = {
  committeeTerm: { findFirst: jest.Mock };
  committeeList: { findMany: jest.Mock };
  committeeGovernanceConfig: { findFirst: jest.Mock };
  committeeMembership: { findMany: jest.Mock };
  auditLog: { findMany: jest.Mock };
  report: { findFirst: jest.Mock };
};

const prismaMock = prisma as unknown as MockPrisma;

describe('fetchCommitteeData', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reads active members from CommitteeMembership with voterRecord include', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    prismaMock.committeeList.findMany.mockResolvedValue([]);

    await fetchCommitteeData();

    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith({
      where: { termId: 'term-1' },
      include: {
        memberships: {
          where: {
            termId: 'term-1',
            status: 'ACTIVE',
          },
          include: {
            voterRecord: true,
          },
        },
      },
    });
  });

  it('throws when there is no active term', async () => {
    const consoleSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    prismaMock.committeeTerm.findFirst.mockResolvedValue(null);

    await expect(fetchCommitteeData()).rejects.toThrow(
      /No active CommitteeTerm/,
    );
    expect(prismaMock.committeeList.findMany).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});

describe('fetchSignInSheetData', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('fetches all committees when scope is countywide (no cityTown/legDistrict filter)', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    prismaMock.committeeList.findMany.mockResolvedValue([]);

    await fetchSignInSheetData('countywide');

    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termId: 'term-1' },
        include: expect.any(Object),
        orderBy: [
          { cityTown: 'asc' },
          { legDistrict: 'asc' },
          { electionDistrict: 'asc' },
        ],
      }),
    );
  });

  it('filters by cityTown when scope is jurisdiction', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    prismaMock.committeeList.findMany.mockResolvedValue([]);

    await fetchSignInSheetData('jurisdiction', 'ROCHESTER');

    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termId: 'term-1', cityTown: 'ROCHESTER' },
      }),
    );
  });

  it('filters by cityTown and legDistrict when scope is jurisdiction', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    prismaMock.committeeList.findMany.mockResolvedValue([]);

    await fetchSignInSheetData('jurisdiction', 'ROCHESTER', 1);

    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termId: 'term-1', cityTown: 'ROCHESTER', legDistrict: 1 },
      }),
    );
  });

  it('throws when scope is jurisdiction and cityTown is empty', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });

    await expect(fetchSignInSheetData('jurisdiction', '')).rejects.toThrow(
      /cityTown is required when scope is jurisdiction/,
    );
    await expect(
      fetchSignInSheetData('jurisdiction', undefined),
    ).rejects.toThrow(/cityTown is required when scope is jurisdiction/);
    expect(prismaMock.committeeList.findMany).not.toHaveBeenCalled();
  });
});

describe('fetchCommitteeRosterData', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('fetches all committees when scope is countywide', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    prismaMock.committeeList.findMany.mockResolvedValue([]);

    await fetchCommitteeRosterData('countywide');

    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termId: 'term-1' },
        include: expect.any(Object),
        orderBy: [
          { cityTown: 'asc' },
          { legDistrict: 'asc' },
          { electionDistrict: 'asc' },
        ],
      }),
    );
  });

  it('filters by cityTown and legDistrict when scope is jurisdiction', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    prismaMock.committeeList.findMany.mockResolvedValue([]);

    await fetchCommitteeRosterData('jurisdiction', 'ROCHESTER', 1);

    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termId: 'term-1', cityTown: 'ROCHESTER', legDistrict: 1 },
      }),
    );
  });

  it('throws when jurisdiction scope is requested without cityTown', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });

    await expect(fetchCommitteeRosterData('jurisdiction', '')).rejects.toThrow(
      /cityTown is required when scope is jurisdiction/,
    );
    expect(prismaMock.committeeList.findMany).not.toHaveBeenCalled();
  });
});

describe('fetchDesignationWeights', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('fetches all committees when scope is countywide or omitted', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    prismaMock.committeeList.findMany.mockResolvedValue([]);

    await fetchDesignationWeights('countywide');
    await fetchDesignationWeights();

    expect(prismaMock.committeeList.findMany).toHaveBeenCalledTimes(2);
    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termId: 'term-1' },
        include: {
          // The weight counts every membership it is given, so former members must not be fetched.
          memberships: {
            where: { termId: 'term-1', status: 'ACTIVE' },
            include: { voterRecord: true },
          },
          seats: { orderBy: { seatNumber: 'asc' } },
        },
        orderBy: [
          { cityTown: 'asc' },
          { legDistrict: 'asc' },
          { electionDistrict: 'asc' },
        ],
      }),
    );
  });

  it('filters by cityTown when scope is jurisdiction', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    prismaMock.committeeList.findMany.mockResolvedValue([]);

    await fetchDesignationWeights('jurisdiction', 'ROCHESTER');

    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termId: 'term-1', cityTown: 'ROCHESTER' },
      }),
    );
  });

  it('filters by cityTown and legDistrict when scope is jurisdiction', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    prismaMock.committeeList.findMany.mockResolvedValue([]);

    await fetchDesignationWeights('jurisdiction', 'ROCHESTER', 1);

    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termId: 'term-1', cityTown: 'ROCHESTER', legDistrict: 1 },
      }),
    );
  });

  it('throws when scope is jurisdiction and cityTown is empty', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });

    await expect(fetchDesignationWeights('jurisdiction', '')).rejects.toThrow(
      /cityTown is required when scope is jurisdiction/,
    );
    await expect(
      fetchDesignationWeights('jurisdiction', undefined),
    ).rejects.toThrow(/cityTown is required when scope is jurisdiction/);
    expect(prismaMock.committeeList.findMany).not.toHaveBeenCalled();
  });
});

describe('mapCommitteesToReportShape', () => {
  it('builds report members from memberships/voterRecord records', () => {
    const input: CommitteeWithMembers[] = [
      {
        id: 1,
        cityTown: 'ROCHESTER',
        legDistrict: 1,
        electionDistrict: 42,
        termId: 'term-1',
        ltedWeight: null,
        memberships: [
          {
            id: 'membership-1',
            voterRecordId: 'VRC001',
            committeeListId: 1,
            termId: 'term-1',
            status: 'ACTIVE',
            membershipType: 'APPOINTED',
            seatNumber: 1,
            submittedAt: new Date('2025-01-01'),
            activatedAt: new Date('2025-01-02'),
            confirmedAt: null,
            resignedAt: null,
            removedAt: null,
            rejectedAt: null,
            rejectionNote: null,
            removalReason: null,
            removalNotes: null,
            resignationDateReceived: null,
            resignationMethod: null,
            petitionVoteCount: null,
            petitionPrimaryDate: null,
            submittedById: null,
            submissionMetadata: null,
            meetingRecordId: null,
            petitionSeatNumber: null,
            exitReportedAt: new Date('2026-10-30T15:04:05.678Z'),
            exitReportedById: 'leader-1',
            exitReportedKind: 'RESIGNATION',
            replacementMembershipId: null,
            resignationLetterKey: null,
            resignationLetterContentType: null,
            resignationLetterFileName: null,
            voterRecord: {
              VRCNUM: 'VRC001',
              latestRecordEntryYear: 2025,
              latestRecordEntryNumber: 1,
              firstName: 'Jane',
              middleInitial: null,
              lastName: 'Doe',
              suffixName: null,
              houseNum: 123,
              halfAddress: null,
              street: 'Main St',
              apartment: null,
              resAddrLine2: null,
              resAddrLine3: null,
              city: 'ROCHESTER',
              state: 'NY',
              zipCode: '14604',
              zipSuffix: null,
              telephone: null,
              email: null,
              mailingAddress1: null,
              mailingAddress2: null,
              mailingAddress3: null,
              mailingAddress4: null,
              mailingCity: null,
              mailingState: null,
              mailingZip: null,
              mailingZipSuffix: null,
              party: 'DEM',
              gender: null,
              DOB: null,
              L_T: null,
              electionDistrict: 42,
              countyLegDistrict: '1',
              stateAssmblyDistrict: '1',
              stateSenateDistrict: '1',
              congressionalDistrict: '1',
              CC_WD_Village: null,
              townCode: '001',
              lastUpdate: null,
              originalRegDate: null,
              statevid: null,
              hasDiscrepancy: null,
              addressForCommittee: null,
              committeeId: null,
            },
          },
        ],
      },
    ];
    const output = mapCommitteesToReportShape(input);

    expect(output).toHaveLength(1);
    expect(output[0]).toMatchObject({
      cityTown: 'ROCHESTER',
      legDistrict: 1,
      committees: {
        '42': [expect.objectContaining({ VRCNUM: 'VRC001' })],
      },
    });

    const member = output[0]?.committees['42']?.[0];
    expect(member).toMatchObject({
      VRCNUM: 'VRC001',
      firstName: 'Jane',
      lastName: 'Doe',
      city: 'ROCHESTER',
      state: 'NY',
      zipCode: '14604',
    });
    expect(typeof member?.name).toBe('string');
    expect(typeof member?.address).toBe('string');
  });

  it('excludes committees with no active memberships from report shape', () => {
    const input: CommitteeWithMembers[] = [
      {
        id: 1,
        cityTown: 'ROCHESTER',
        legDistrict: 1,
        electionDistrict: 42,
        termId: 'term-1',
        ltedWeight: null,
        memberships: [],
      },
    ];
    const output = mapCommitteesToReportShape(input);
    expect(output).toHaveLength(0);
  });
});

describe('computeDesignationWeight', () => {
  it("carries the committee's per-seat LTED weight onto the summary", () => {
    // Only the fields computeDesignationWeight reads; `satisfies` keeps them
    // checked against the real type before the narrowing cast.
    const committeeWithLtedWeight = (
      ltedWeight: CommitteeWithMembersAndSeats['ltedWeight'],
    ) =>
      ({
        id: 1,
        cityTown: 'ROCHESTER',
        legDistrict: 17,
        electionDistrict: 1,
        termId: 'term-1',
        ltedWeight,
        seats: [],
        memberships: [],
      }) satisfies Pick<
        CommitteeWithMembersAndSeats,
        | 'id'
        | 'cityTown'
        | 'legDistrict'
        | 'electionDistrict'
        | 'termId'
        | 'ltedWeight'
        | 'seats'
        | 'memberships'
      > as CommitteeWithMembersAndSeats;

    expect(
      computeDesignationWeight(
        committeeWithLtedWeight(new Prisma.Decimal('128.5')),
      ).ltedWeight,
    ).toBe(128.5);
    expect(
      computeDesignationWeight(committeeWithLtedWeight(null)).ltedWeight,
    ).toBeNull();
  });

  it('throws deterministic error for duplicate active memberships on same seat', () => {
    expect(() =>
      computeDesignationWeight({
        id: 1,
        cityTown: 'ROCHESTER',
        legDistrict: 1,
        electionDistrict: 1,
        termId: 'term-1',
        ltedWeight: null,
        seats: [
          {
            id: 'seat-1',
            committeeListId: 1,
            termId: 'term-1',
            seatNumber: 1,
            isPetitioned: true,
            weight: 0.25,
          },
        ],
        memberships: [
          {
            id: 'm-1',
            voterRecordId: 'voter-1',
            committeeListId: 1,
            termId: 'term-1',
            status: 'ACTIVE',
            membershipType: 'PETITIONED',
            seatNumber: 1,
            submittedAt: new Date('2025-01-01'),
            activatedAt: null,
            confirmedAt: null,
            resignedAt: null,
            removedAt: null,
            rejectedAt: null,
            rejectionNote: null,
            removalReason: null,
            removalNotes: null,
            resignationDateReceived: null,
            resignationMethod: null,
            petitionVoteCount: null,
            petitionPrimaryDate: null,
            submittedById: null,
            submissionMetadata: null,
            meetingRecordId: null,
            petitionSeatNumber: null,
            voterRecord: {
              VRCNUM: 'voter-1',
              latestRecordEntryYear: 2025,
              latestRecordEntryNumber: 1,
              firstName: null,
              middleInitial: null,
              lastName: null,
              suffixName: null,
              houseNum: null,
              halfAddress: null,
              street: null,
              apartment: null,
              resAddrLine2: null,
              resAddrLine3: null,
              city: null,
              state: null,
              zipCode: null,
              zipSuffix: null,
              telephone: null,
              email: null,
              mailingAddress1: null,
              mailingAddress2: null,
              mailingAddress3: null,
              mailingAddress4: null,
              mailingCity: null,
              mailingState: null,
              mailingZip: null,
              mailingZipSuffix: null,
              party: null,
              gender: null,
              DOB: null,
              L_T: null,
              electionDistrict: null,
              countyLegDistrict: null,
              stateAssmblyDistrict: null,
              stateSenateDistrict: null,
              congressionalDistrict: null,
              CC_WD_Village: null,
              townCode: null,
              lastUpdate: null,
              originalRegDate: null,
              statevid: null,
              hasDiscrepancy: null,
              addressForCommittee: null,
              committeeId: null,
            },
          },
          {
            id: 'm-2',
            voterRecordId: 'voter-2',
            committeeListId: 1,
            termId: 'term-1',
            status: 'ACTIVE',
            membershipType: 'APPOINTED',
            seatNumber: 1,
            submittedAt: new Date('2025-01-01'),
            activatedAt: null,
            confirmedAt: null,
            resignedAt: null,
            removedAt: null,
            rejectedAt: null,
            rejectionNote: null,
            removalReason: null,
            removalNotes: null,
            resignationDateReceived: null,
            resignationMethod: null,
            petitionVoteCount: null,
            petitionPrimaryDate: null,
            submittedById: null,
            submissionMetadata: null,
            meetingRecordId: null,
            petitionSeatNumber: null,
            voterRecord: {
              VRCNUM: 'voter-2',
              latestRecordEntryYear: 2025,
              latestRecordEntryNumber: 1,
              firstName: null,
              middleInitial: null,
              lastName: null,
              suffixName: null,
              houseNum: null,
              halfAddress: null,
              street: null,
              apartment: null,
              resAddrLine2: null,
              resAddrLine3: null,
              city: null,
              state: null,
              zipCode: null,
              zipSuffix: null,
              telephone: null,
              email: null,
              mailingAddress1: null,
              mailingAddress2: null,
              mailingAddress3: null,
              mailingAddress4: null,
              mailingCity: null,
              mailingState: null,
              mailingZip: null,
              mailingZipSuffix: null,
              party: null,
              gender: null,
              DOB: null,
              L_T: null,
              electionDistrict: null,
              countyLegDistrict: null,
              stateAssmblyDistrict: null,
              stateSenateDistrict: null,
              congressionalDistrict: null,
              CC_WD_Village: null,
              townCode: null,
              lastUpdate: null,
              originalRegDate: null,
              statevid: null,
              hasDiscrepancy: null,
              addressForCommittee: null,
              committeeId: null,
            },
          },
        ],
      } as unknown as CommitteeWithMembers),
    ).toThrow(/Data integrity error: duplicate active memberships/);
  });
});

describe('fetchVacancyData', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('throws when scope is jurisdiction and cityTown is empty', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });

    await expect(
      fetchVacancyData('jurisdiction', 'vacantOnly', ''),
    ).rejects.toThrow(/cityTown is required when scope is jurisdiction/);
    expect(prismaMock.committeeList.findMany).not.toHaveBeenCalled();
  });

  it('fetches committees with seats and memberships when scope is countywide', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    prismaMock.committeeGovernanceConfig.findFirst.mockResolvedValue({
      maxSeatsPerLted: 4,
    });
    prismaMock.committeeList.findMany.mockResolvedValue([
      {
        id: 1,
        cityTown: 'ROCHESTER',
        legDistrict: 1,
        electionDistrict: 42,
        termId: 'term-1',
        seats: [
          { seatNumber: 1, isPetitioned: false },
          { seatNumber: 2, isPetitioned: false },
          { seatNumber: 3, isPetitioned: true },
          { seatNumber: 4, isPetitioned: true },
        ],
        memberships: [
          { seatNumber: 1, voterRecord: {} },
          { seatNumber: 2, voterRecord: {} },
          { seatNumber: 3, voterRecord: {} },
        ],
      },
    ]);

    const rows = await fetchVacancyData('countywide', 'all');

    expect(prismaMock.committeeList.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termId: 'term-1' },
        include: expect.objectContaining({
          seats: expect.any(Object),
          memberships: expect.any(Object),
        }),
        orderBy: [
          { cityTown: 'asc' },
          { legDistrict: 'asc' },
          { electionDistrict: 'asc' },
        ],
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      cityTown: 'ROCHESTER',
      legDistrict: 1,
      electionDistrict: 42,
      totalSeats: 4,
      filledSeats: 3,
      vacantSeats: 1,
    });
  });
});

describe('fetchChangesData', () => {
  const dateFrom = '2026-07-06';
  const dateTo = '2026-07-06';
  const fromInclusive = new Date(Date.UTC(2026, 6, 6));
  const toExclusive = new Date(Date.UTC(2026, 6, 7));

  /** Minimal membership row for fetchChangesData filtering tests. */
  function buildRemovedMembership(removedAt: Date) {
    return {
      id: 'm-1',
      voterRecordId: 'voter-1',
      committeeListId: 1,
      termId: 'term-1',
      status: 'REMOVED',
      membershipType: 'APPOINTED',
      seatNumber: 1,
      submittedAt: null,
      activatedAt: null,
      confirmedAt: null,
      resignedAt: null,
      removedAt,
      rejectedAt: null,
      rejectionNote: null,
      removalReason: 'Term ended',
      removalNotes: null,
      resignationDateReceived: null,
      resignationMethod: null,
      petitionVoteCount: null,
      petitionPrimaryDate: null,
      submittedById: null,
      submissionMetadata: null,
      meetingRecordId: null,
      petitionSeatNumber: null,
      voterRecord: {
        VRCNUM: 'VRC001',
        firstName: 'Jane',
        lastName: 'Doe',
      },
      committeeList: {
        cityTown: 'ROCHESTER',
        legDistrict: 1,
        electionDistrict: 42,
        seats: [] as { seatNumber: number; petitionOutcomeRecordedAt: Date }[],
      },
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
  });

  it('throws when dateFrom or dateTo is invalid', async () => {
    await expect(
      fetchChangesData('countywide', 'invalid', '2025-01-15'),
    ).rejects.toThrow(/Invalid dateFrom or dateTo/);
    await expect(
      fetchChangesData('countywide', '2025-01-15', '2025-01-01'),
    ).rejects.toThrow(/dateFrom must be <= dateTo/);
  });

  it('throws when scope is jurisdiction and cityTown is empty', async () => {
    await expect(
      fetchChangesData('jurisdiction', '2025-01-01', '2025-01-31', ''),
    ).rejects.toThrow(/cityTown is required when scope is jurisdiction/);
  });

  it('queries with half-open UTC range ending at start of day after dateTo', async () => {
    prismaMock.committeeMembership.findMany.mockResolvedValue([]);

    await fetchChangesData('countywide', dateFrom, dateTo);

    expect(prismaMock.committeeMembership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          termId: 'term-1',
          OR: [
            { activatedAt: { gte: fromInclusive, lt: toExclusive } },
            { resignedAt: { gte: fromInclusive, lt: toExclusive } },
            { removedAt: { gte: fromInclusive, lt: toExclusive } },
            { confirmedAt: { gte: fromInclusive, lt: toExclusive } },
            { petitionPrimaryDate: { gte: fromInclusive, lt: toExclusive } },
          ],
        }),
      }),
    );
  });

  it.each([
    ['start of dateFrom', new Date(Date.UTC(2026, 6, 6, 0, 0, 0, 0))],
    ['noon on dateTo', new Date(Date.UTC(2026, 6, 6, 12, 0, 0, 0))],
    ['end of dateTo', new Date(Date.UTC(2026, 6, 6, 23, 59, 59, 999))],
  ])('includes removedAt event at %s', async (_label, removedAt) => {
    prismaMock.committeeMembership.findMany.mockResolvedValue([
      buildRemovedMembership(removedAt),
    ]);

    const rows = await fetchChangesData('countywide', dateFrom, dateTo);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      memberName: 'Jane Doe',
      changeType: 'Removed',
      changeDate: '2026-07-06',
      details: 'Term ended',
    });
  });

  it('excludes removedAt event at start of the next day', async () => {
    prismaMock.committeeMembership.findMany.mockResolvedValue([
      buildRemovedMembership(new Date(Date.UTC(2026, 6, 7, 0, 0, 0, 0))),
    ]);

    const rows = await fetchChangesData('countywide', dateFrom, dateTo);

    expect(rows).toHaveLength(0);
  });

  describe('petition outcomes (Admin-only, leader-petition-visibility/01)', () => {
    const primaryDate = new Date(Date.UTC(2026, 6, 6, 0, 0, 0, 0));

    function petitionMemberships() {
      const base = buildRemovedMembership(primaryDate);
      return [
        {
          ...base,
          id: 'm-won',
          status: 'ACTIVE',
          membershipType: 'PETITIONED',
          removedAt: null,
          removalReason: null,
          activatedAt: new Date(Date.UTC(2026, 6, 6, 15, 0, 0, 0)),
          petitionVoteCount: 120,
          petitionPrimaryDate: primaryDate,
          voterRecord: { VRCNUM: 'VRC-W', firstName: 'Win', lastName: 'Ner' },
        },
        {
          ...base,
          id: 'm-sitting-winner',
          status: 'ACTIVE',
          membershipType: 'PETITIONED',
          removedAt: null,
          petitionSeatNumber: 1,
          activatedAt: new Date('2026-03-01T15:00:00Z'),
          petitionVoteCount: 90,
          petitionPrimaryDate: primaryDate,
          voterRecord: { VRCNUM: 'VRC-S', firstName: 'Sid', lastName: 'Sitting' },
          committeeList: {
            ...base.committeeList,
            seats: [
              { seatNumber: 1, petitionOutcomeRecordedAt: new Date('2026-07-06T18:00:00Z') },
            ],
          },
        },
        {
          ...base,
          id: 'm-tie-votes',
          status: 'PETITIONED_TIE',
          membershipType: 'PETITIONED',
          removedAt: null,
          petitionVoteCount: 20,
          petitionPrimaryDate: primaryDate,
          voterRecord: { VRCNUM: 'VRC-V', firstName: 'Val', lastName: 'Votes' },
        },
        {
          ...base,
          id: 'm-lost',
          status: 'PETITIONED_LOST',
          membershipType: 'PETITIONED',
          seatNumber: null,
          removedAt: null,
          removalReason: null,
          petitionVoteCount: 47,
          petitionPrimaryDate: primaryDate,
          voterRecord: { VRCNUM: 'VRC-L', firstName: 'Lou', lastName: 'Lost' },
        },
        {
          ...base,
          id: 'm-tie',
          status: 'PETITIONED_TIE',
          membershipType: 'PETITIONED',
          seatNumber: null,
          removedAt: null,
          removalReason: null,
          petitionVoteCount: null,
          petitionPrimaryDate: primaryDate,
          voterRecord: { VRCNUM: 'VRC-T', firstName: 'Tia', lastName: 'Tie' },
        },
        {
          ...base,
          id: 'm-appointed',
          status: 'ACTIVE',
          membershipType: 'APPOINTED',
          removedAt: null,
          removalReason: null,
          activatedAt: new Date(Date.UTC(2026, 6, 6, 9, 0, 0, 0)),
          voterRecord: {
            VRCNUM: 'VRC-A',
            firstName: 'Ann',
            middleInitial: 'Q',
            lastName: 'Appointed',
            suffixName: 'JR',
          },
        },
      ];
    }

    it.each([
      ['the month they joined', '2026-03-01', '2026-03-31', [['2026-03-01', 'Added', '']]],
      [
        'the month of the primary',
        '2026-06-01',
        '2026-06-30',
        [['2026-06-23', 'Petition Won', '120 votes']],
      ],
    ])('dates a sitting member\'s win by the primary: %s', async (_label, from, to, expected) => {
      const base = buildRemovedMembership(primaryDate);
      prismaMock.committeeMembership.findMany.mockResolvedValue([
        {
          ...base,
          status: 'ACTIVE',
          membershipType: 'PETITIONED',
          removedAt: null,
          petitionSeatNumber: 1,
          activatedAt: new Date('2026-03-01T15:00:00Z'),
          petitionVoteCount: 120,
          petitionPrimaryDate: new Date('2026-06-23'),
          committeeList: {
            ...base.committeeList,
            seats: [
              { seatNumber: 1, petitionOutcomeRecordedAt: new Date('2026-07-02T15:00:00Z') },
            ],
          },
        },
      ]);
      const rows = await fetchChangesData('countywide', from, to, undefined, undefined, {
        includePetitionOutcomes: true,
      });
      expect(rows.map((r) => [r.changeDate, r.changeType, r.details])).toEqual(expected);
    });

    function summarize(rows: Awaited<ReturnType<typeof fetchChangesData>>) {
      return rows
        .map((r) => [r.memberName, r.changeType, r.details])
        .sort((a, b) => a[0].localeCompare(b[0]));
    }

    it('reports Petition Won/Lost rows with vote counts when included (Admin)', async () => {
      prismaMock.committeeMembership.findMany.mockResolvedValue(
        petitionMemberships(),
      );

      const rows = await fetchChangesData(
        'countywide',
        dateFrom,
        dateTo,
        undefined,
        undefined,
        {
          includePetitionOutcomes: true,
        },
      );

      expect(summarize(rows)).toEqual([
        ['Ann Q Appointed JR', 'Added', ''],
        ['Lou Lost', 'Petition Lost', '47 votes'],
        ['Sid Sitting', 'Petition Won', '90 votes'],
        ['Tia Tie', 'Petition Lost', 'Tie'],
        ['Val Votes', 'Petition Lost', 'Tie, 20 votes'],
        ['Win Ner', 'Petition Won', '120 votes'],
      ]);
    });

    it.each([
      ['explicitly false (Leader job)', { includePetitionOutcomes: false }],
      ['absent (fail closed)', undefined],
    ])(
      'reports a win as plain Added and drops losses when %s',
      async (_label, options) => {
        prismaMock.committeeMembership.findMany.mockResolvedValue(
          petitionMemberships(),
        );

        const rows = await fetchChangesData(
          'countywide',
          dateFrom,
          dateTo,
          undefined,
          undefined,
          options,
        );

        expect(summarize(rows)).toEqual([
          ['Ann Q Appointed JR', 'Added', ''],
          ['Win Ner', 'Added', ''],
        ]);
        const serialized = JSON.stringify(rows);
        expect(serialized).not.toMatch(/Petition|votes|Tie/);
      },
    );
  });
});

describe('fetchPetitionOutcomesData', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('throws when scope is jurisdiction and cityTown is empty', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });

    await expect(fetchPetitionOutcomesData('jurisdiction', '')).rejects.toThrow(
      /cityTown is required when scope is jurisdiction/,
    );
  });

  it('orders rows by town, district, ED and seat, which the PDF relies on', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    const candidate = (
      cityTown: string,
      legDistrict: number,
      electionDistrict: number,
      petitionSeatNumber: number,
    ) => ({
      termId: 'term-1',
      status: 'ACTIVE',
      membershipType: 'PETITIONED',
      petitionSeatNumber,
      petitionVoteCount: null,
      petitionPrimaryDate: null,
      committeeList: {
        id: `${cityTown}-${legDistrict}-${electionDistrict}`,
        cityTown,
        legDistrict,
        electionDistrict,
      },
      voterRecord: { VRCNUM: 'V1', firstName: 'ALEX', lastName: 'SAMPLE' },
    });
    prismaMock.committeeMembership.findMany
      .mockResolvedValueOnce([
        candidate('ROCHESTER', 21, 10, 1),
        candidate('ROCHESTER', 21, 2, 2),
        candidate('BRIGHTON', 16, 3, 1),
        candidate('ROCHESTER', 3, 40, 1),
        candidate('ROCHESTER', 21, 2, 1),
      ])
      .mockResolvedValueOnce([]);

    const rows = await fetchPetitionOutcomesData('countywide');

    expect(
      rows.map((r) => [r.cityTown, r.legDistrict, r.electionDistrict, r.seatNumber]),
    ).toEqual([
      ['BRIGHTON', 16, 3, 1],
      ['ROCHESTER', 3, 40, 1],
      ['ROCHESTER', 21, 2, 1],
      ['ROCHESTER', 21, 2, 2],
      ['ROCHESTER', 21, 10, 1],
    ]);
  });

  it('labels a contested committee winner Won, and lists the candidates without a seat last', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    const candidate = (
      electionDistrict: number,
      name: string,
      status: string,
      petitionSeatNumber: number | null,
    ) => ({
      termId: 'term-1',
      status,
      membershipType: 'PETITIONED',
      petitionSeatNumber,
      petitionVoteCount: 10,
      petitionPrimaryDate: null,
      committeeList: {
        id: electionDistrict,
        cityTown: 'BRIGHTON',
        legDistrict: 16,
        electionDistrict,
      },
      voterRecord: { VRCNUM: name, firstName: name, lastName: 'SAMPLE' },
    });
    prismaMock.committeeMembership.findMany
      .mockResolvedValueOnce([
        candidate(1, 'ANA', 'ACTIVE', 1),
        candidate(2, 'UMA', 'ACTIVE', 1),
        // The loser here has since been appointed, so no row says there was a primary.
        candidate(3, 'WES', 'ACTIVE', 1),
      ])
      .mockResolvedValueOnce([
        candidate(1, 'LEO', 'PETITIONED_LOST', null),
        candidate(1, 'TIA', 'PETITIONED_TIE', null),
      ]);
    const recorded = (entityId: string, ...outcomes: string[]) => ({
      entityId,
      metadata: { candidateOutcomes: outcomes.map((outcome) => ({ outcome })) },
    });
    prismaMock.auditLog.findMany.mockResolvedValueOnce([
      recorded('1', 'UNOPPOSED'),
      recorded('1', 'WON', 'LOST', 'TIE'),
      recorded('2', 'WON', 'LOST'),
      recorded('2', 'UNOPPOSED'),
      recorded('3', 'WON', 'LOST'),
    ]);

    const rows = await fetchPetitionOutcomesData('countywide');

    expect(
      rows.map((r) => [r.electionDistrict, r.candidateName, r.seatNumber, r.outcome]),
    ).toEqual([
      [1, 'ANA SAMPLE', 1, 'Won'],
      [1, 'LEO SAMPLE', null, 'Lost'],
      [1, 'TIA SAMPLE', null, 'Tie'],
      [2, 'UMA SAMPLE', 1, 'Unopposed'],
      [3, 'WES SAMPLE', 1, 'Won'],
    ]);
  });

  it('tells a Jr. from a Sr. by the suffix', async () => {
    prismaMock.committeeTerm.findFirst.mockResolvedValue({ id: 'term-1' });
    const candidate = (suffixName: string) => ({
      id: suffixName,
      termId: 'term-1',
      status: 'ACTIVE',
      membershipType: 'PETITIONED',
      petitionSeatNumber: 1,
      petitionVoteCount: null,
      petitionPrimaryDate: null,
      committeeList: {
        id: 1,
        cityTown: 'BRIGHTON',
        legDistrict: 16,
        electionDistrict: 1,
      },
      voterRecord: {
        VRCNUM: suffixName,
        firstName: 'ALEX',
        middleInitial: 'Q',
        lastName: 'SAMPLE',
        suffixName,
      },
    });
    prismaMock.committeeMembership.findMany
      .mockResolvedValueOnce([candidate('JR'), candidate('SR')])
      .mockResolvedValueOnce([]);

    const rows = await fetchPetitionOutcomesData('countywide');

    expect(rows.map((row) => row.candidateName)).toEqual([
      'ALEX Q SAMPLE JR',
      'ALEX Q SAMPLE SR',
    ]);
  });
});

describe('getPetitionOutcomeLabel', () => {
  it('returns Lost for PETITIONED_LOST', () => {
    expect(getPetitionOutcomeLabel('PETITIONED_LOST', 'PETITIONED', true)).toBe(
      'Lost',
    );
  });
  it('returns Tie for PETITIONED_TIE', () => {
    expect(getPetitionOutcomeLabel('PETITIONED_TIE', 'PETITIONED', true)).toBe(
      'Tie',
    );
  });
  it('returns Unopposed when ACTIVE and there was no primary', () => {
    expect(getPetitionOutcomeLabel('ACTIVE', 'PETITIONED', false)).toBe(
      'Unopposed',
    );
  });
  it('returns Won when ACTIVE after a primary', () => {
    expect(getPetitionOutcomeLabel('ACTIVE', 'PETITIONED', true)).toBe('Won');
  });
});

describe('fetchLatestVoterImportCompletedAt', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should take the latest completed, non-deleted voter import', async () => {
    const completedAt = new Date('2026-09-23T14:00:00Z');
    prismaMock.report.findFirst.mockResolvedValue({ completedAt });

    await expect(fetchLatestVoterImportCompletedAt()).resolves.toBe(completedAt);

    expect(prismaMock.report.findFirst).toHaveBeenCalledWith({
      where: {
        ReportType: 'VoterImport',
        status: 'COMPLETED',
        deleted: false,
        completedAt: { not: null },
      },
      orderBy: { completedAt: 'desc' },
      select: { completedAt: true },
    });
  });

  it('should return null when there is no completed import', async () => {
    prismaMock.report.findFirst.mockResolvedValue(null);

    await expect(fetchLatestVoterImportCompletedAt()).resolves.toBeNull();
  });
});

describe('mapCommitteesToReportShape member contact', () => {
  const committeeWithMember = (submissionMetadata: unknown) =>
    ({
      cityTown: 'BRIGHTON',
      legDistrict: 16,
      electionDistrict: 1,
      memberships: [
        {
          submissionMetadata,
          voterRecord: {
            VRCNUM: 'voter-1',
            email: 'voter@example.invalid',
            telephone: '5855550100',
          },
        },
      ],
    }) as unknown as CommitteeWithMembers;

  const firstMember = (committee: CommitteeWithMembers) =>
    mapCommitteesToReportShape([committee])[0]?.committees['1']?.[0];

  it('should replace voter record contact with Leader-entered values', () => {
    const member = firstMember(
      committeeWithMember({
        email: 'leader@example.invalid',
        phone: '5855550199',
      }),
    );

    expect(member?.email).toBe('leader@example.invalid');
    expect(member?.telephone).toBe('5855550199');
  });

  it('should keep voter record contact when metadata is null', () => {
    const member = firstMember(committeeWithMember(null));

    expect(member?.email).toBe('voter@example.invalid');
    expect(member?.telephone).toBe('5855550100');
  });
});
