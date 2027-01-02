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
    .map((field) =>
      field === 'VRCNUM'
        ? '990000001'
        : DATES.includes(field)
          ? '01/01/2000'
          : '',
    )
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
  jest
    .mocked(bulkSaveVoterRecords)
    .mockReset()
    .mockImplementation((rows) =>
      Promise.resolve({ created: rows.length, updated: 0 }),
    );
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('a download that breaks off fails the import', () => {
  it('midway through the file', async () => {
    const { prisma, download } = setup();
    download.push('"1","Test');
    const result = parseVoterFileFromStream(download, 2026, 1, prisma, 'monroe');
    setImmediate(() => download.destroy(new Error('aborted')));

    await expect(result).rejects.toThrow('aborted');
  });

  it('while the old archive rows are being deleted', async () => {
    let finishCleanup = () => {};
    const cleanup = new Promise<void>((resolve) => (finishCleanup = resolve));
    const { prisma, download } = setup(cleanup);
    const deleteMany = jest.spyOn(prisma.voterRecordArchive, 'deleteMany');
    download.push(ROW.repeat(5000));
    const result = parseVoterFileFromStream(download, 2026, 1, prisma, 'monroe');
    result.catch(() => undefined);
    while (deleteMany.mock.calls.length === 0) await tick();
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
    const result = parseVoterFileFromStream(download, 2026, 1, prisma, 'monroe');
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
  const { prisma } = setup();
  Object.assign(prisma, {
    dropdownLists: {
      findMany: () => Promise.resolve([]),
      upsert: () => Promise.resolve({}),
    },
  });
  const file = Readable.from(Buffer.from(ROW.repeat(5001)));

  await expect(
    parseVoterFileFromStream(file, 2026, 1, prisma, 'monroe'),
  ).resolves.toMatchObject({ recordsProcessed: 5001, recordsCreated: 5001 });
});

it('saves a full last batch once', async () => {
  const { prisma } = setup();
  Object.assign(prisma, {
    dropdownLists: {
      findMany: () => Promise.resolve([]),
      upsert: () => Promise.resolve({}),
    },
  });

  await parseVoterFileFromStream(
    Readable.from(Buffer.from(ROW.repeat(5000))),
    2026,
    1,
    prisma,
    'monroe',
  );
  expect(bulkSaveVoterRecords).toHaveBeenCalledTimes(1);
});

it("says how many voters are saved when a row after the first batch doesn't fit", async () => {
  const { prisma } = setup();
  const file = Readable.from(
    Buffer.from(ROW.repeat(7499) + ROW.replace('990000001', '') + ROW),
  );

  await expect(
    parseVoterFileFromStream(file, 2026, 1, prisma, 'monroe'),
  ).rejects.toThrow(
    /Row 7500: The voter ID .* The first 5,000 voters are already saved, and the rest aren't\. To finish, correct only that row/,
  );
});
