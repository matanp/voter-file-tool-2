import {
  adminDateSchema,
  calendarDateFromDb,
  calendarDateFromPicker,
  calendarDateSchema,
  calendarDateToDb,
  formatCalendarDate,
  parseCalendarDateInput,
  readStoredCalendarDate,
  voterSearchDateSchema,
} from '../calendarDate';

const day = (text: string) => calendarDateSchema.parse(text);
const messages = (schema: typeof adminDateSchema, value: unknown) =>
  schema.safeParse(value).error?.issues.map((issue) => issue.message);

describe('calendarDateSchema', () => {
  it.each(['0001-01-01', '1850-01-01', '2024-02-29', '9999-12-31'])(
    'accepts %s',
    (text) => expect(calendarDateSchema.safeParse(text).success).toBe(true),
  );

  it.each([
    '2026-02-31',
    '2026-02-29',
    '1900-02-29',
    '2026-13-01',
    '2026-2-3',
    '2026-02-03T00:00:00.000Z',
    '12026-02-03',
    '',
  ])('refuses "%s"', (text) =>
    expect(calendarDateSchema.safeParse(text).success).toBe(false),
  );
});

describe('input schemas', () => {
  it.each([
    [adminDateSchema, '2000-01-01', '2100-12-31', '1999-12-31', '2101-01-01'],
    [
      voterSearchDateSchema,
      '1800-01-01',
      '2100-12-31',
      '1799-12-31',
      '2101-01-01',
    ],
  ])('limits the year', (schema, first, last, before, after) => {
    expect(schema.parse(first)).toBe(first);
    expect(schema.parse(last)).toBe(last);
    const message = [
      `Use a year from ${first.slice(0, 4)} to ${last.slice(0, 4)}`,
    ];
    expect(messages(schema, before)).toEqual(message);
    expect(messages(schema, after)).toEqual(message);
  });

  it('accepts 1850-01-01 as a searched birth date, but not as an admin date', () => {
    expect(voterSearchDateSchema.safeParse('1850-01-01').success).toBe(true);
    expect(adminDateSchema.safeParse('1850-01-01').success).toBe(false);
  });

  it('gives one message for a day that is missing or not real', () => {
    expect(messages(adminDateSchema, '')).toEqual(['Date is required']);
    expect(messages(adminDateSchema, undefined)).toEqual(['Date is required']);
    for (const value of ['2026-02-31', '2023-02-29', 'soon', null, 5]) {
      expect(messages(adminDateSchema, value)).toEqual([
        'Use a real date, such as 2026-11-03',
      ]);
    }
    expect(adminDateSchema.safeParse('2024-02-29').success).toBe(true);
  });
});

describe('parseCalendarDateInput', () => {
  it.each([
    ['2026-11-03', '2026-11-03'],
    ['2026-1-3', '2026-01-03'],
    ['11/3/2026', '2026-11-03'],
    ['01/03/2026', '2026-01-03'],
    [' 2/29/2024 ', '2024-02-29'],
  ])('reads "%s"', (text, expected) =>
    expect(parseCalendarDateInput(text)).toBe(expected),
  );

  it.each([
    '',
    '2026-02-31',
    '2/29/2023',
    '13/1/2026',
    '11/3/26',
    'November 3, 2026',
    '2026-11-03T00:00:00.000Z',
    '2026/11/03',
  ])('refuses "%s"', (text) => expect(parseCalendarDateInput(text)).toBeNull());
});

describe('calendarDateFromPicker', () => {
  it('takes the local day, at any time of day', () => {
    expect(calendarDateFromPicker(new Date(2026, 2, 5))).toBe('2026-03-05');
    expect(calendarDateFromPicker(new Date(2026, 2, 5, 23, 59, 59))).toBe(
      '2026-03-05',
    );
  });

  it('throws on an invalid date', () => {
    expect(() => calendarDateFromPicker(new Date(NaN))).toThrow(RangeError);
  });
});

describe('the Prisma edge', () => {
  it('stores a day as UTC midnight', () => {
    expect(calendarDateToDb(day('2026-03-05')).toISOString()).toBe(
      '2026-03-05T00:00:00.000Z',
    );
    expect(calendarDateToDb(day('0099-01-01')).getUTCFullYear()).toBe(99);
  });

  it.each([
    '2026-03-05T00:00:00.000Z',
    '2026-03-05T08:00:00.000Z',
    '2026-03-05T12:00:00.000Z',
    '2026-03-05T23:59:59.999Z',
  ])('reads %s as its UTC day', (stored) =>
    expect(calendarDateFromDb(new Date(stored))).toBe('2026-03-05'),
  );
});

describe('readStoredCalendarDate', () => {
  it.each([
    ['2026-06-23', '2026-06-23'],
    ['2026-06-23T00:00:00.000Z', '2026-06-23'],
    ['2026-06-23T12:00:00.000Z', '2026-06-23'],
    ['2026-06-23T22:00:00-04:00', '2026-06-24'],
  ])('reads %s as %s', (value, expected) =>
    expect(readStoredCalendarDate(value)).toBe(expected),
  );

  it.each([
    null,
    undefined,
    '',
    'not a date',
    'June 23, 2026',
    '2026-02-31',
    '2026-02-31T00:00:00.000Z',
    '9999-12-31T23:00:00-05:00',
    '0000-01-01T00:00:00+05:00',
  ])('gives null for %s', (value) =>
    expect(readStoredCalendarDate(value)).toBeNull(),
  );
});

describe('formatCalendarDate', () => {
  it('formats each style', () => {
    expect(formatCalendarDate(day('1972-03-05'), 'numeric')).toBe('3/5/1972');
    expect(formatCalendarDate(day('2026-03-05'), 'medium')).toBe('Mar 5, 2026');
    expect(formatCalendarDate(day('2026-03-05'), 'long')).toBe('March 5, 2026');
    expect(formatCalendarDate(day('2026-03-05'), 'ordinal')).toBe(
      'March 5th, 2026',
    );
    expect(formatCalendarDate(day('2026-11-03'), 'mediumWithWeekday')).toBe(
      'Tue, Nov 3, 2026',
    );
  });

  it.each([
    ['01', '1st'],
    ['02', '2nd'],
    ['03', '3rd'],
    ['04', '4th'],
    ['11', '11th'],
    ['12', '12th'],
    ['13', '13th'],
    ['21', '21st'],
    ['22', '22nd'],
    ['23', '23rd'],
    ['30', '30th'],
    ['31', '31st'],
  ])('writes day %s as %s', (dd, expected) =>
    expect(formatCalendarDate(day(`2026-03-${dd}`), 'ordinal')).toBe(
      `March ${expected}, 2026`,
    ),
  );
});
