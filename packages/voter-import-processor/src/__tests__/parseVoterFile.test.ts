import type { PrismaClient } from '@prisma/client';
import { Readable } from 'node:stream';
import { parseVoterFileFromStream } from '../parseVoterFile';

it('fails the import when the download breaks off midway', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  // The file breaks off inside its first row, so only the archive cleanup touches the database.
  const prisma = {
    voterRecordArchive: { deleteMany: () => Promise.resolve({ count: 0 }) },
  } as unknown as PrismaClient;
  const download = new Readable({ read: () => undefined });
  download.push('"1","Test');

  const result = parseVoterFileFromStream(download, 2026, 1, prisma);
  setImmediate(() => download.destroy(new Error('aborted')));

  await expect(result).rejects.toThrow('aborted');
});
