import { buildPrismaWhereClause } from '@voter-file-tool/shared-validators';

const where = (values: string[]) =>
  buildPrismaWhereClause([{ field: 'halfAddress', values }]);

describe('buildPrismaWhereClause - half address', () => {
  it('finds the stored -1 when searched as shown, "1/2"', () => {
    expect(where(['1/2'])).toEqual({ halfAddress: { in: ['1/2', '-1'] } });
  });

  it('still finds the stored value itself', () => {
    expect(where(['-1'])).toEqual({ halfAddress: { in: ['-1'] } });
    expect(where(['0'])).toEqual({ halfAddress: { in: ['0'] } });
  });

  it('keeps every value of a multi-value search', () => {
    expect(where(['1/2', 'A'])).toEqual({
      halfAddress: { in: ['1/2', '-1', 'A'] },
    });
  });
});
