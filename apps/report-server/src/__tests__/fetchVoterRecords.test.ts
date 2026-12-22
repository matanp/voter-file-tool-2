import { fetchVoterRecords } from '../lib/fetchVoterRecords';
import { prisma } from '../lib/prisma';

jest.mock('../lib/prisma', () => ({
  prisma: {
    voterRecord: { count: jest.fn(), findMany: jest.fn() },
    voterValueAlias: { findMany: jest.fn() },
  },
}));

describe('fetchVoterRecords', () => {
  it('exports voters under every spelling of the city searched for', async () => {
    const voters = [{ city: 'WEST HENRIETTA' }, { city: 'W HENRIETTA' }];
    (prisma.voterValueAlias.findMany as jest.Mock).mockResolvedValue([
      { field: 'city', variant: 'W HENRIETTA', preferred: 'WEST HENRIETTA' },
    ]);
    (prisma.voterRecord.count as jest.Mock).mockResolvedValue(2);
    (prisma.voterRecord.findMany as jest.Mock).mockResolvedValue(voters);

    const records = await fetchVoterRecords([
      { field: 'city', values: ['WEST HENRIETTA'] },
    ]);

    const where = { city: { in: ['WEST HENRIETTA', 'W HENRIETTA'] } };
    expect(prisma.voterRecord.count).toHaveBeenCalledWith({ where });
    expect(prisma.voterRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where })
    );
    expect(records).toEqual(voters);
  });
});
