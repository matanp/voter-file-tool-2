import { getMostRecentImportVersion } from '@voter-file-tool/shared-prisma';
import { parseVoterFileFromStream } from '@voter-file-tool/voter-import-processor';
import { JobRefusedError } from '../jobRefusedError';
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
const KEY = 'voter-file-uploads/1-voters.txt';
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
      processVoterImport(KEY, 2026, 2, 'job', ['sameEntry']),
    ).rejects.toThrow('2026 entry 2 is older than the latest import, 2026 entry 3');
    expect(streamFileFromR2).not.toHaveBeenCalled();
    expect(parse).not.toHaveBeenCalled();
  });

  it('refuses a version imported while the job was queued, unless repeating it was confirmed', async () => {
    latestIs({ year: 2026, recordEntryNumber: 2 });

    await expect(
      processVoterImport(KEY, 2026, 2, 'job', ['skipsEntry']),
    ).rejects.toThrow('2026 entry 2 was already imported');
    expect(parse).not.toHaveBeenCalled();

    await expect(
      processVoterImport(KEY, 2026, 2, 'job', ['sameEntry']),
    ).resolves.toEqual(stats);
  });

  it('marks a refusal as one, so the user is told why', async () => {
    latestIs({ year: 2026, recordEntryNumber: 3 });

    await expect(
      processVoterImport(KEY, 2026, 2, 'job', []),
    ).rejects.toBeInstanceOf(JobRefusedError);
  });

  it('checks an import only after the one before it has finished', async () => {
    latestIs({ year: 2026, recordEntryNumber: 1 });
    let finishFirst = () => {};
    parse.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirst = () => {
            latestIs({ year: 2026, recordEntryNumber: 3 });
            resolve(stats);
          };
        }),
    );

    const newer = processVoterImport(KEY, 2026, 3, 'job-1', ['skipsEntry']);
    const older = processVoterImport(KEY, 2026, 2, 'job-2', []);
    const refused = expect(older).rejects.toBeInstanceOf(JobRefusedError);
    await new Promise(setImmediate);
    expect(getMostRecentImportVersion).toHaveBeenCalledTimes(1);

    finishFirst();
    await expect(newer).resolves.toEqual(stats);
    await refused;
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it('runs the next import after one fails', async () => {
    latestIs(null);
    parse.mockRejectedValueOnce(new Error('bad row'));

    const failed = processVoterImport(KEY, 2026, 1, 'job-1', []);
    const next = processVoterImport(KEY, 2026, 1, 'job-2', []);
    await expect(failed).rejects.toThrow('bad row');
    await expect(next).resolves.toEqual(stats);
  });

  it.each([
    ['a newer version', { year: 2026, recordEntryNumber: 1 }],
    ['the first import into an empty database', null],
  ])('imports %s', async (_name, latest) => {
    latestIs(latest);

    await expect(
      processVoterImport(KEY, 2026, 2, 'job', []),
    ).resolves.toEqual(stats);
    expect(parse).toHaveBeenCalledTimes(1);
  });
});
