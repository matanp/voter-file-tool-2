import { getMostRecentImportVersion } from '@voter-file-tool/shared-prisma';
import { parseVoterFileFromStream } from '@voter-file-tool/voter-import-processor';
import { processVoterImport } from '../reportProcessors/voterImportProcessor';
import { streamFileFromR2 } from '../s3Utils';

jest.mock('../lib/prisma', () => ({ prisma: {} }));
jest.mock('../s3Utils', () => ({ streamFileFromR2: jest.fn() }));
jest.mock('@voter-file-tool/shared-prisma', () => ({
  getMostRecentImportVersion: jest.fn(),
}));
// Parsing starts by deleting the entry's archive rows, so a refused import must never reach it.
jest.mock('@voter-file-tool/voter-import-processor', () => ({
  parseVoterFileFromStream: jest.fn(),
}));

const latestIs = (version: { year: number; recordEntryNumber: number } | null) =>
  jest.mocked(getMostRecentImportVersion).mockResolvedValue(version);
const parse = jest.mocked(parseVoterFileFromStream);
const stats = {
  recordsProcessed: 1,
  recordsCreated: 1,
  recordsUpdated: 0,
  dropdownsUpdated: true,
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  parse.mockResolvedValue(stats);
});

afterEach(() => jest.restoreAllMocks());

describe('processVoterImport', () => {
  it('refuses a version that became old while the job was queued', async () => {
    latestIs({ year: 2026, recordEntryNumber: 3 });

    await expect(
      processVoterImport('key', 2026, 2, 'job', ['sameEntry']),
    ).rejects.toThrow('2026 entry 2 is older than the latest import, 2026 entry 3');
    expect(streamFileFromR2).not.toHaveBeenCalled();
    expect(parse).not.toHaveBeenCalled();
  });

  it('refuses a version imported while the job was queued, unless repeating it was confirmed', async () => {
    latestIs({ year: 2026, recordEntryNumber: 2 });

    await expect(
      processVoterImport('key', 2026, 2, 'job', ['skipsEntry']),
    ).rejects.toThrow('2026 entry 2 was already imported');
    expect(parse).not.toHaveBeenCalled();

    await expect(
      processVoterImport('key', 2026, 2, 'job', ['sameEntry']),
    ).resolves.toEqual(stats);
  });

  it.each([
    ['a newer version', { year: 2026, recordEntryNumber: 1 }],
    ['the first import into an empty database', null],
  ])('imports %s', async (_name, latest) => {
    latestIs(latest);

    await expect(
      processVoterImport('key', 2026, 2, 'job', []),
    ).resolves.toEqual(stats);
    expect(parse).toHaveBeenCalledTimes(1);
  });
});
