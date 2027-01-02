import { processAbsenteeReport } from '../reportProcessors/absenteeReportProcessor';
import { processVoterImport } from '../reportProcessors/voterImportProcessor';
import { downloadFileFromR2, streamFileFromR2 } from '../s3Utils';

jest.mock('../lib/prisma', () => ({ prisma: {} }));
jest.mock('../s3Utils', () => ({
  downloadFileFromR2: jest.fn(),
  streamFileFromR2: jest.fn(),
}));

const BAD_KEYS = [
  'resignation-letters/staging/a.pdf',
  'someone/voterList/report.xlsx',
  'voter-file-uploads/../x',
  'csv-uploads/../x',
];

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('jobs refuse a file outside their upload folder before reading it', () => {
  it.each(BAD_KEYS)('voter import: %s', async (key) => {
    await expect(
      processVoterImport(key, 2026, 1, 'job', [], 'monroe'),
    ).rejects.toThrow('not an uploaded voter file');
    expect(streamFileFromR2).not.toHaveBeenCalled();
  });

  it.each(BAD_KEYS)('absentee report: %s', async (key) => {
    await expect(processAbsenteeReport('out', 'job', key)).rejects.toThrow(
      'not an uploaded CSV file',
    );
    expect(downloadFileFromR2).not.toHaveBeenCalled();
  });
});
