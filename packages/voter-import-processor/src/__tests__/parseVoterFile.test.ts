import type { PrismaClient } from '@prisma/client';
import { Readable } from 'node:stream';
import { parseVoterFileFromStream } from '../parseVoterFile';
import {
  bulkSaveVoterRecords,
  exampleVoterRecord,
} from '../voterRecordProcessor';

jest.mock('../voterRecordProcessor', () => ({
  ...jest.requireActual<object>('../voterRecordProcessor'),
  bulkSaveVoterRecords: jest.fn(),
}));

const DATES = ['DOB', 'lastUpdate', 'originalRegDate'];
const ROW =
  Object.keys(exampleVoterRecord)
    .map((field) => (DATES.includes(field) ? '01/01/2000' : ''))
    .join(',') + '\n';
const tick = () => new Promise((resolve) => setImmediate(resolve));

const setup = (cleanup: Promise<unknown> = Promise.resolve()) => {
  const prisma = {
    voterRecordArchive: {
      deleteMany: () => cleanup.then(() => ({ count: 0 })),
    },
  } as unknown as PrismaClient;
  const download = new Readable({ read: () => undefined });
  return { prisma, download };
};

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('a download that breaks off fails the import', () => {
  it('midway through the file', async () => {
    const { prisma, download } = setup();
    download.push('"1","Test');
    const result = parseVoterFileFromStream(download, 2026, 1, prisma);
    setImmediate(() => download.destroy(new Error('aborted')));

    await expect(result).rejects.toThrow('aborted');
  });

  it('while the old archive rows are being deleted', async () => {
    let finishCleanup = () => {};
    const cleanup = new Promise<void>((resolve) => (finishCleanup = resolve));
    const { prisma, download } = setup(cleanup);
    const result = parseVoterFileFromStream(download, 2026, 1, prisma);
    download.destroy(new Error('aborted'));
    await tick();
    finishCleanup();

    await expect(result).rejects.toThrow('aborted');
  });

  it('only after the batch being saved has finished', async () => {
    let finishSave = () => {};
    const save = new Promise<{ created: number; updated: number }>(
      (resolve) => {
        finishSave = () => resolve({ created: 5000, updated: 0 });
      },
    );
    jest.mocked(bulkSaveVoterRecords).mockReturnValueOnce(save);
    const { prisma, download } = setup();
    download.push(ROW.repeat(5000));
    let settled = false;
    const result = parseVoterFileFromStream(download, 2026, 1, prisma);
    result.catch(() => undefined).finally(() => (settled = true));
    while (jest.mocked(bulkSaveVoterRecords).mock.calls.length === 0) {
      await tick();
    }

    download.destroy(new Error('aborted'));
    await tick();
    await tick();
    expect(settled).toBe(false);

    finishSave();
    await expect(result).rejects.toThrow('aborted');
  });
});

it('imports a whole file, saving the last rows at the end', async () => {
  jest
    .mocked(bulkSaveVoterRecords)
    .mockImplementation((rows) =>
      Promise.resolve({ created: rows.length, updated: 0 }),
    );
  const { prisma } = setup();
  Object.assign(prisma, {
    dropdownLists: {
      findMany: () => Promise.resolve([]),
      upsert: () => Promise.resolve({}),
    },
  });
  const file = Readable.from(Buffer.from(ROW.repeat(5001)));

  await expect(
    parseVoterFileFromStream(file, 2026, 1, prisma),
  ).resolves.toMatchObject({ recordsProcessed: 5001, recordsCreated: 5001 });
});
