import type { Readable } from 'node:stream';
import { calendarDateSchema } from '@voter-file-tool/shared-validators';
import type { ReactElement } from 'react';
import ReactDOMServer from 'react-dom/server';
import * as XLSX from 'xlsx';
import type {
  ChangesReportRow,
  DesignationWeightSummary,
  PetitionOutcomeRow,
  VacancyReportRow,
} from '../committeeMappingHelpers';
import ChangesReport from '../components/ChangesReport';
import DesignationWeightSummaryReport, {
  groupWeightSummaries,
} from '../components/DesignationWeightSummary';
import PetitionOutcomesReport from '../components/PetitionOutcomesReport';
import VacancyReport from '../components/VacancyReport';
import { buildSignInSheets } from '../signInSheetHelpers';
import {
  generateChangesReportXLSXAndUpload,
  generateDesignationWeightSummaryXLSXAndUpload,
  generatePetitionOutcomesReportXLSXAndUpload,
} from '../xlsxGenerator';

let uploaded: Buffer;
jest.mock('../s3Utils', () => ({
  uploadFileToR2: async (stream: Readable) => {
    uploaded = Buffer.concat(await stream.toArray());
    return true;
  },
}));

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

const day = calendarDateSchema.parse('2026-03-05');
const place = (legDistrict: number) => ({
  cityTown: 'WHEATLAND',
  legDistrict,
  electionDistrict: 7,
});
const change = (legDistrict: number): ChangesReportRow => ({
  ...place(legDistrict),
  memberName: 'Test Member',
  changeType: 'Added',
  changeDate: day,
  details: '',
});
const vacancy = (legDistrict: number): VacancyReportRow => ({
  ...place(legDistrict),
  totalSeats: 4,
  filledSeats: 1,
  vacantSeats: 3,
  petitionedSeats: 2,
  vacantPetitionedSeats: 1,
  nonPetitionedSeats: 2,
});
const outcome = (legDistrict: number): PetitionOutcomeRow => ({
  ...place(legDistrict),
  committeeListId: 1,
  seatNumber: 1,
  candidateName: 'Test Candidate',
  voteCount: 10,
  outcome: 'Won',
  primaryDate: day,
});
const weights = (legDistrict: number): DesignationWeightSummary => ({
  ...place(legDistrict),
  committeeListId: 1,
  ltedWeight: null,
  totalWeight: 0,
  totalContributingSeats: 0,
  seats: [
    {
      seatNumber: 1,
      isPetitioned: true,
      isOccupied: true,
      occupantMembershipType: 'PETITIONED',
      seatWeight: null,
      contributes: false,
      contributionWeight: 0,
    },
  ],
  missingWeightSeatNumbers: [1],
});

const text = (report: ReactElement) =>
  ReactDOMServer.renderToStaticMarkup(report).replace(/<[^>]*>/g, '|');

const reports: Record<string, (legDistrict: number) => string> = {
  changes: (ld) =>
    text(
      <ChangesReport rows={[change(ld)]} dateFrom={day} dateTo={day} reportAuthor="Tester" />,
    ),
  vacancy: (ld) =>
    text(<VacancyReport rows={[vacancy(ld)]} reportAuthor="Tester" />),
  petitionOutcomes: (ld) =>
    text(<PetitionOutcomesReport rows={[outcome(ld)]} reportAuthor="Tester" />),
  weights: (ld) =>
    text(
      <DesignationWeightSummaryReport
        groups={groupWeightSummaries([weights(ld)])}
        grandTotal={{ baseWeight: 0, designationWeight: 0, incomplete: true }}
        ltTownTable={null}
        scopeDescription="WHEATLAND"
        reportAuthor="Tester"
        committeesWithMissingWeights={[place(ld)]}
      />,
    ),
};

describe('a town with no legislative districts', () => {
  it.each(Object.keys(reports))('is named without one in the %s PDF', (name) => {
    const html = reports[name]!(-1);
    expect(html).toContain('WHEATLAND');
    expect(html).not.toMatch(/-1|LD ?\d|Legislative District/);
  });

  it('still names a real district in each PDF', () => {
    expect(reports.changes!(5)).toContain('|WHEATLAND||5||7|');
    expect(reports.vacancy!(5)).toContain('WHEATLAND, LD 5|');
    expect(reports.petitionOutcomes!(5)).toContain('City/Town: WHEATLAND, LD 5, ED 7');
    expect(reports.weights!(5)).toContain('City/Town: WHEATLAND, Legislative District: 5');
    expect(reports.weights!(5)).toContain('WHEATLAND LD5 ED007');
  });

  it('is a blank cell in each workbook, and a real district is a number', async () => {
    const districtCells = (column: number) => {
      const workbook = XLSX.read(uploaded, { type: 'buffer' });
      const rows = XLSX.utils.sheet_to_json<unknown[]>(
        workbook.Sheets[workbook.SheetNames[0]!]!,
        { header: 1, defval: '' },
      );
      return rows
        .filter((row) => row[column - 1] === 'WHEATLAND')
        .map((row) => row[column]);
    };

    await generateChangesReportXLSXAndUpload([change(-1), change(5)], 'f.xlsx');
    expect(districtCells(3)).toEqual(['', 5]);
    await generatePetitionOutcomesReportXLSXAndUpload([outcome(-1), outcome(5)], 'f.xlsx');
    expect(districtCells(1)).toEqual(['', 5]);
    await generateDesignationWeightSummaryXLSXAndUpload(
      [weights(-1), weights(5)],
      'jurisdiction',
      'f.xlsx',
    );
    expect(districtCells(1)).toEqual(['', 5]);
  });

  it('is named without one on a sign-in sheet narrowed to it', () => {
    const [sheet] = buildSignInSheets(
      [{ ...place(-1), members: [] }],
      { cityTown: 'WHEATLAND', legDistrict: -1 },
    );
    expect(sheet?.committeeLabel).toBe('Wheatland');
  });
});
