/**
 * The contents of every Excel report, compared with a stored snapshot. After an intended change,
 * update it with `pnpm --filter node-pdf-generation exec jest -u xlsxSnapshots` and review the diff.
 */
import { readFileSync } from 'fs';
import path from 'path';
import type { Readable } from 'stream';
import {
  CSV_UPLOAD_PREFIX,
  convertPrismaVoterRecordToAPI,
} from '@voter-file-tool/shared-validators';
import { buildCommitteeRosterReportConfig } from '../committeeRosterConfig';
import { processAbsenteeReport } from '../reportProcessors';
import { downloadFileFromR2, uploadFileToR2 } from '../s3Utils';
import {
  generateChangesReportXLSXAndUpload,
  generateDesignationWeightSummaryXLSXAndUpload,
  generatePetitionOutcomesReportXLSXAndUpload,
  generateUnifiedXLSXAndUpload,
  generateVacancyReportXLSXAndUpload,
} from '../xlsxGenerator';
import {
  changesRows,
  committeeGroups,
  petitionOutcomeRows,
  vacancyRows,
  weightSummaries,
} from './fixtures/xlsx/reports';
import { awkwardVoter, blankVoter, fullVoter } from './fixtures/xlsx/voters';
import { describeWorkbook } from './helpers/describeWorkbook';

jest.mock('../s3Utils', () => ({
  downloadFileFromR2: jest.fn(),
  uploadFileToR2: jest.fn(),
}));

const FILE_NAME = 'reports/snapshot.xlsx';
const voters = [fullVoter, awkwardVoter, blankVoter].map(convertPrismaVoterRecordToAPI);

let uploads: Buffer[] = [];

beforeEach(() => {
  uploads = [];
  jest.mocked(uploadFileToR2).mockImplementation(async (stream: Readable, key, fileType) => {
    expect([key, fileType]).toEqual([FILE_NAME, 'xlsx']);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    uploads.push(Buffer.concat(chunks));
    return true;
  });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function uploadedWorkbook(generate: () => Promise<void>): Promise<string> {
  await generate();
  expect(uploads).toHaveLength(1);
  return describeWorkbook(uploads[0]!);
}

describe('Excel report snapshots', () => {
  it('voter list with the default columns', async () => {
    expect(
      await uploadedWorkbook(() => generateUnifiedXLSXAndUpload(voters, FILE_NAME, {}, 'voterList')),
    ).toMatchSnapshot();
  });

  it('voter list with every field', async () => {
    expect(
      await uploadedWorkbook(() =>
        generateUnifiedXLSXAndUpload(
          voters,
          FILE_NAME,
          {
            selectedFields: Object.keys(fullVoter) as (keyof typeof fullVoter)[],
            includeCompoundFields: { name: true, address: true, mailingAddress: true },
          },
          'voterList',
        ),
      ),
    ).toMatchSnapshot();
  });

  it('voter list with a chosen column order and headers', async () => {
    expect(
      await uploadedWorkbook(() =>
        generateUnifiedXLSXAndUpload(
          voters,
          FILE_NAME,
          {
            selectedFields: ['party', 'DOB', 'telephone', 'city'],
            includeCompoundFields: { name: true, address: false },
            columnOrder: ['DOB', 'name', 'telephone'],
            columnHeaders: { name: 'Voter', party: ' ' },
          },
          'voterList',
        ),
      ),
    ).toMatchSnapshot();
  });

  it('LD committees', async () => {
    expect(
      await uploadedWorkbook(() =>
        generateUnifiedXLSXAndUpload(
          committeeGroups,
          FILE_NAME,
          {
            selectedFields: ['electionDistrict', 'VRCNUM', 'telephone', 'DOB'],
            includeCompoundFields: { name: true, address: true },
          },
          'ldCommittees',
        ),
      ),
    ).toMatchSnapshot();
  });

  it('committee roster with every column', async () => {
    const { xlsx } = buildCommitteeRosterReportConfig({
      type: 'committeeRoster',
      name: 'Roster',
      format: 'xlsx',
      scope: 'countywide',
      includeFields: ['email', 'telephone'],
      xlsxConfig: { includeCompoundFields: { name: true, address: true, mailingAddress: true } },
      reportAuthor: 'Tester',
      jobId: 'job-1',
    });
    expect(
      await uploadedWorkbook(() =>
        generateUnifiedXLSXAndUpload(committeeGroups, FILE_NAME, xlsx, 'ldCommittees'),
      ),
    ).toMatchSnapshot();
  });

  it.each(['jurisdiction', 'countywide'] as const)('designation weight summary, %s', async (scope) => {
    expect(
      await uploadedWorkbook(() =>
        generateDesignationWeightSummaryXLSXAndUpload(weightSummaries, scope, FILE_NAME),
      ),
    ).toMatchSnapshot();
  });

  it('vacancy report', async () => {
    expect(
      await uploadedWorkbook(() => generateVacancyReportXLSXAndUpload(vacancyRows, FILE_NAME)),
    ).toMatchSnapshot();
  });

  it('changes report', async () => {
    expect(
      await uploadedWorkbook(() => generateChangesReportXLSXAndUpload(changesRows, FILE_NAME)),
    ).toMatchSnapshot();
  });

  it('petition outcomes report', async () => {
    expect(
      await uploadedWorkbook(() =>
        generatePetitionOutcomesReportXLSXAndUpload(petitionOutcomeRows, FILE_NAME),
      ),
    ).toMatchSnapshot();
  });

  it('absentee report from an uploaded CSV', async () => {
    jest
      .mocked(downloadFileFromR2)
      .mockResolvedValue(readFileSync(path.join(__dirname, 'fixtures/xlsx/absentee.csv')));
    expect(
      await uploadedWorkbook(() =>
        processAbsenteeReport(FILE_NAME, 'job-1', `${CSV_UPLOAD_PREFIX}absentee.csv`),
      ),
    ).toMatchSnapshot();
  });
});
