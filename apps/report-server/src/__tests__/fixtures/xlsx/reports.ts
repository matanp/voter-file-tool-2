import { calendarDateSchema } from '@voter-file-tool/shared-validators';
import {
  mapVoterRecordToMember,
  type ChangesReportRow,
  type CommitteeReportStructure,
  type DesignationWeightSummary,
  type PetitionOutcomeRow,
  type VacancyReportRow,
} from '../../../committeeMappingHelpers';
import { awkwardVoter, blankVoter, fullVoter } from './voters';

const day = (value: string) => calendarDateSchema.parse(value);

/** Two Rochester LDs and a town: Rochester sheets are named by LD, a town's by its name. */
export const committeeGroups: CommitteeReportStructure[] = [
  {
    cityTown: 'ROCHESTER',
    legDistrict: 4,
    committees: {
      '6': [fullVoter, awkwardVoter].map(mapVoterRecordToMember),
      '45': [blankVoter].map(mapVoterRecordToMember),
    },
  },
  {
    cityTown: 'ROCHESTER',
    legDistrict: 21,
    committees: { '101': [fullVoter].map(mapVoterRecordToMember) },
  },
  {
    cityTown: 'EAST ROCHESTER',
    legDistrict: 48,
    committees: { '1': [awkwardVoter].map(mapVoterRecordToMember) },
  },
];

type SeatInput = [petitioned: boolean, occupant: 'PETITIONED' | 'APPOINTED' | null];

function weightSummary(
  place: Pick<DesignationWeightSummary, 'cityTown' | 'legDistrict' | 'electionDistrict'>,
  ltedWeight: number | null,
  seatInputs: SeatInput[],
): DesignationWeightSummary {
  const seats = seatInputs.map(([isPetitioned, occupant], i) => {
    const contributes = isPetitioned && occupant !== null && ltedWeight !== null;
    return {
      seatNumber: i + 1,
      isPetitioned,
      isOccupied: occupant !== null,
      occupantMembershipType: occupant,
      seatWeight: ltedWeight,
      contributes,
      contributionWeight: contributes ? ltedWeight : 0,
    };
  });
  const contributing = seats.filter((s) => s.contributes);
  return {
    committeeListId: place.legDistrict * 1000 + place.electionDistrict,
    ...place,
    ltedWeight,
    totalWeight: contributing.length * (ltedWeight ?? 0),
    totalContributingSeats: contributing.length,
    seats,
    missingWeightSeatNumbers:
      ltedWeight === null ? seats.filter((s) => s.isPetitioned).map((s) => s.seatNumber) : [],
  };
}

/** Out of order on purpose, with one committee whose weight is unknown. */
export const weightSummaries: DesignationWeightSummary[] = [
  weightSummary({ cityTown: 'GREECE', legDistrict: 50, electionDistrict: 12 }, 80.75, [
    [true, 'PETITIONED'],
    [true, null],
    [false, 'APPOINTED'],
    [false, null],
  ]),
  weightSummary({ cityTown: 'ROCHESTER', legDistrict: 17, electionDistrict: 2 }, null, [
    [true, 'PETITIONED'],
    [true, 'APPOINTED'],
  ]),
  weightSummary({ cityTown: 'ROCHESTER', legDistrict: 17, electionDistrict: 1 }, 128.5, [
    [true, 'PETITIONED'],
    [true, 'PETITIONED'],
    [true, 'APPOINTED'],
    [true, null],
  ]),
];

export const vacancyRows: VacancyReportRow[] = [
  {
    cityTown: 'BRIGHTON',
    legDistrict: 45,
    electionDistrict: 3,
    totalSeats: 4,
    filledSeats: 1,
    vacantSeats: 3,
    petitionedSeats: 3,
    vacantPetitionedSeats: 2,
    nonPetitionedSeats: 1,
  },
  {
    cityTown: 'ROCHESTER',
    legDistrict: 17,
    electionDistrict: 12,
    totalSeats: 2,
    filledSeats: 2,
    vacantSeats: 0,
    petitionedSeats: 2,
    vacantPetitionedSeats: 0,
    nonPetitionedSeats: 0,
  },
];

export const changesRows: ChangesReportRow[] = [
  {
    memberName: "ZOË O'TEST",
    cityTown: 'ROCHESTER',
    legDistrict: 17,
    electionDistrict: 6,
    changeType: 'Added',
    changeDate: day('2026-02-09'),
    details: 'Seat 2, "appointed"',
  },
  {
    memberName: 'FULL TESTER',
    cityTown: 'BRIGHTON',
    legDistrict: 45,
    electionDistrict: 12,
    changeType: 'Resigned',
    changeDate: day('2026-02-23'),
    details: '',
  },
];

export const petitionOutcomeRows: PetitionOutcomeRow[] = [
  {
    committeeListId: 1,
    cityTown: 'ROCHESTER',
    legDistrict: 17,
    electionDistrict: 6,
    seatNumber: 1,
    candidateName: 'FULL TESTER',
    voteCount: 120,
    outcome: 'Won',
    primaryDate: day('2026-06-23'),
  },
  {
    committeeListId: 1,
    cityTown: 'ROCHESTER',
    legDistrict: 17,
    electionDistrict: 6,
    seatNumber: 2,
    candidateName: "ZOË O'TEST",
    voteCount: 0,
    outcome: 'Lost',
    primaryDate: day('2026-06-23'),
  },
  {
    committeeListId: 2,
    cityTown: 'BRIGHTON',
    legDistrict: 45,
    electionDistrict: 12,
    seatNumber: 1,
    candidateName: 'SOLE TESTER',
    voteCount: null,
    outcome: 'Unopposed',
    primaryDate: null,
  },
];
