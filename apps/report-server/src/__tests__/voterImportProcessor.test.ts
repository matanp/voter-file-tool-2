import { getMostRecentImportVersion } from '@voter-file-tool/shared-prisma';
import {
  VoterFileRefusedError,
  parseVoterFileFromStream,
} from '@voter-file-tool/voter-import-processor';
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
  VoterFileRefusedError: jest.requireActual<
    typeof import('@voter-file-tool/voter-import-processor')
  >('@voter-file-tool/voter-import-processor').VoterFileRefusedError,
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
  changedValues: {},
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
      processVoterImport(KEY, 2026, 2, 'job', ['sameEntry'], 'monroe'),
    ).rejects.toThrow('2026 entry 2 is older than the latest import, 2026 entry 3');
    expect(streamFileFromR2).not.toHaveBeenCalled();
    expect(parse).not.toHaveBeenCalled();
  });

  it('refuses a version imported while the job was queued, unless repeating it was confirmed', async () => {
    latestIs({ year: 2026, recordEntryNumber: 2 });

    await expect(
      processVoterImport(KEY, 2026, 2, 'job', ['skipsEntry'], 'monroe'),
    ).rejects.toThrow('2026 entry 2 was already imported');
    expect(parse).not.toHaveBeenCalled();

    await expect(
      processVoterImport(KEY, 2026, 2, 'job', ['sameEntry'], 'monroe'),
    ).resolves.toEqual(stats);
  });

  it('marks a refusal as one, so the user is told why', async () => {
    latestIs({ year: 2026, recordEntryNumber: 3 });

    await expect(
      processVoterImport(KEY, 2026, 2, 'job', [], 'monroe'),
    ).rejects.toBeInstanceOf(JobRefusedError);
  });

  it("tells the user why a file doesn't fit its layout, but not about other errors", async () => {
    latestIs(null);
    const run = () => processVoterImport(KEY, 2026, 1, 'job', [], 'onondaga');

    parse.mockRejectedValueOnce(new VoterFileRefusedError('It has 3 columns.'));
    const refused = run();
    await expect(refused).rejects.toBeInstanceOf(JobRefusedError);
    await expect(refused).rejects.toThrow('It has 3 columns.');
    expect(parse.mock.lastCall?.[4]).toBe('onondaga');

    parse.mockRejectedValueOnce(new Error('database'));
    await expect(run()).rejects.not.toBeInstanceOf(JobRefusedError);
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

    const newer = processVoterImport(KEY, 2026, 3, 'job-1', ['skipsEntry'], 'monroe');
    const older = processVoterImport(KEY, 2026, 2, 'job-2', [], 'monroe');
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

    const failed = processVoterImport(KEY, 2026, 1, 'job-1', [], 'monroe');
    const next = processVoterImport(KEY, 2026, 1, 'job-2', [], 'monroe');
    await expect(failed).rejects.toThrow('bad row');
    await expect(next).resolves.toEqual(stats);
  });

  it.each([
    ['a newer version', { year: 2026, recordEntryNumber: 1 }],
    ['the first import into an empty database', null],
  ])('imports %s', async (_name, latest) => {
    latestIs(latest);

    await expect(
      processVoterImport(KEY, 2026, 2, 'job', [], 'monroe'),
    ).resolves.toEqual(stats);
    expect(parse).toHaveBeenCalledTimes(1);
  });
});
