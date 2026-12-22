import { checkImportVersion, nextEntryNumber } from '../voterImportVersion';

const latest = { year: 2026, recordEntryNumber: 3 };
const check = (
  year: number,
  recordEntryNumber: number,
  from: typeof latest | null = latest,
) => {
  const { refusal, warnings } = checkImportVersion(
    { year, recordEntryNumber },
    from,
    2026,
  );
  return { refusal, codes: warnings.map(({ code }) => code) };
};

describe('checkImportVersion', () => {
  it('allows the next entry without a warning', () => {
    expect(check(2026, 4)).toEqual({ refusal: null, codes: [] });
  });

  it("allows entry 1 of a year after the latest import's", () => {
    expect(check(2026, 1, { year: 2025, recordEntryNumber: 9 })).toEqual({
      refusal: null,
      codes: [],
    });
  });

  it.each([
    [2026, 2],
    [2025, 9],
  ])('refuses %i entry %i as older, naming the latest', (year, entry) => {
    const { refusal, codes } = check(year, entry);
    expect(refusal).toContain('2026 entry 3');
    expect(codes).toEqual([]);
  });

  it.each([
    ['the same entry', 2026, 3, ['sameEntry']],
    ['a skipped entry', 2026, 5, ['skipsEntry']],
    ['a future year', 2027, 1, ['futureYear']],
    ['a skipped entry in a future year', 2027, 4, ['skipsEntry', 'futureYear']],
  ])('warns about %s', (_name, year, entry, codes) => {
    expect(check(year, entry)).toEqual({ refusal: null, codes });
  });

  it('warns about repeating an entry in a future year for both reasons', () => {
    expect(check(2027, 2, { year: 2027, recordEntryNumber: 2 }).codes).toEqual([
      'sameEntry',
      'futureYear',
    ]);
  });

  it('allows any entry number first, but still warns about a future year', () => {
    expect(check(2026, 7, null)).toEqual({ refusal: null, codes: [] });
    expect(check(2027, 1, null).codes).toEqual(['futureYear']);
  });
});

describe('nextEntryNumber', () => {
  it("follows the latest entry in its year, and starts at 1 in others", () => {
    expect(nextEntryNumber(latest, 2026)).toBe(4);
    expect(nextEntryNumber(latest, 2027)).toBe(1);
    expect(nextEntryNumber(null, 2026)).toBe(1);
  });
});
