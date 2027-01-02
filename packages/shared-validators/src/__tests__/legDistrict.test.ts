import {
  committeeLabel,
  committeeLabelParts,
  hasLegDistrict,
  legDistrictFromWard,
  legDistrictLabel,
} from '../legDistrict';

describe('legDistrictFromWard', () => {
  it('stores ward 0 as -1 and keeps any other ward', () => {
    expect(legDistrictFromWard(0)).toBe(-1);
    expect(legDistrictFromWard(17)).toBe(17);
  });
});

describe('labels', () => {
  it.each([-1, 0, null, undefined, Number.NaN])('names no district for %p', (legDistrict) => {
    expect(hasLegDistrict({ legDistrict })).toBe(false);
    expect(legDistrictLabel(legDistrict)).toBeNull();
  });

  it('names a real district', () => {
    expect(legDistrictLabel(17)).toBe('LD 17');
  });

  it('leaves the district out of a committee without one', () => {
    const greece = { cityTown: 'GREECE', legDistrict: 1, electionDistrict: 5 };
    expect(committeeLabel(greece)).toBe('GREECE · LD 1 · ED 5');
    expect(committeeLabel({ ...greece, legDistrict: -1 })).toBe('GREECE · ED 5');
    expect(
      committeeLabelParts({ ...greece, legDistrict: -1 }, { spelledOut: true }),
    ).toEqual(['GREECE', 'Election District 5']);
  });
});
