import { applyValueAliases, expandValueAliases } from '../valueAliases';
import type { SearchQueryField } from '../schemas/report';

const aliases = [
  { field: 'city', variant: 'W HENRIETTA', preferred: 'WEST HENRIETTA' },
  { field: 'city', variant: 'W. HENRIETTA', preferred: 'WEST HENRIETTA' },
  { field: 'city', variant: 'E ROCHESTER', preferred: 'EAST ROCHESTER' },
];
const group = ['WEST HENRIETTA', 'W HENRIETTA', 'W. HENRIETTA'];

describe('expandValueAliases', () => {
  it.each(['WEST HENRIETTA', 'W HENRIETTA'])(
    'expands %s to every spelling in its group',
    (value) => {
      expect(
        expandValueAliases([{ field: 'city', values: [value] }], aliases)
      ).toEqual([{ field: 'city', values: group }]);
    }
  );

  it('lists each spelling once when a query names several from one group', () => {
    expect(
      expandValueAliases([{ field: 'city', values: group }], aliases)
    ).toEqual([{ field: 'city', values: group }]);
  });

  it('leaves ungrouped cities and other fields alone', () => {
    const query: SearchQueryField[] = [
      { field: 'city', values: ['WEBSTER'] },
      { field: 'street', values: ['W HENRIETTA'] },
      { field: 'hasEmail', value: true },
    ];
    expect(expandValueAliases(query, aliases)).toEqual(query);
  });
});

describe('applyValueAliases', () => {
  it('reads aliases only when the query has a city', async () => {
    const findMany = jest.fn().mockResolvedValue(aliases);
    const client = { voterValueAlias: { findMany } };

    const byName: SearchQueryField[] = [{ field: 'lastName', values: ['DOE'] }];
    expect(await applyValueAliases(client, byName)).toEqual(byName);
    expect(findMany).not.toHaveBeenCalled();

    expect(
      await applyValueAliases(client, [
        { field: 'city', values: ['WEST HENRIETTA'] },
      ])
    ).toEqual([{ field: 'city', values: group }]);
  });
});
