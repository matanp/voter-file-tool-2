import { toDbSentinelValue } from '../committeeUtils';
import { LEG_DISTRICT_SENTINEL } from '../constants';

describe('toDbSentinelValue', () => {
  it('returns LEG_DISTRICT_SENTINEL for undefined', () => {
    expect(toDbSentinelValue(undefined)).toBe(LEG_DISTRICT_SENTINEL);
  });

  it('returns same value for valid integer', () => {
    expect(toDbSentinelValue(5)).toBe(5);
  });

  it('returns parsed integer for valid string', () => {
    expect(toDbSentinelValue('10')).toBe(10);
  });

  it('returns LEG_DISTRICT_SENTINEL for empty string', () => {
    expect(toDbSentinelValue('')).toBe(LEG_DISTRICT_SENTINEL);
  });

  it('throws for non-integer string', () => {
    expect(() => toDbSentinelValue('abc')).toThrow(/Invalid legDistrict/);
  });

  it('throws for non-integer number', () => {
    expect(() => toDbSentinelValue(3.14)).toThrow(/Invalid legDistrict/);
  });

  it('returns LEG_DISTRICT_SENTINEL for whitespace-only string', () => {
    expect(toDbSentinelValue('   ')).toBe(LEG_DISTRICT_SENTINEL);
  });

  it('throws for string float value', () => {
    expect(() => toDbSentinelValue('3.14')).toThrow(/Invalid legDistrict/);
  });
});
