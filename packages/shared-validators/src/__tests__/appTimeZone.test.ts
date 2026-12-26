import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import { calendarDayInZone, dayRangeInZone } from '../appTimeZone';

const NEW_YORK = 'America/New_York';
const HOUR_MS = 60 * 60 * 1000;

const hoursIn = ({ gte, lt }: { gte: Date; lt: Date }) =>
  (lt.getTime() - gte.getTime()) / HOUR_MS;

describe('calendarDayInZone', () => {
  it.each([
    ['2026-11-22T01:08:00Z', NEW_YORK, '2026-11-21'],
    ['2026-11-22T01:08:00Z', 'UTC', '2026-11-22'],
    ['2026-11-22T04:59:59.999Z', NEW_YORK, '2026-11-21'],
    ['2026-11-22T05:00:00Z', NEW_YORK, '2026-11-22'],
    ['2026-01-01T04:30:00Z', NEW_YORK, '2025-12-31'],
    ['2026-03-05T12:00:00Z', 'Pacific/Auckland', '2026-03-06'],
  ])('%s in %s falls on %s', (instant, zone, day) => {
    expect(calendarDayInZone(new Date(instant), zone)).toBe(day);
  });

  it('throws on an invalid date', () => {
    expect(() => calendarDayInZone(new Date('nope'), NEW_YORK)).toThrow(
      RangeError,
    );
  });
});

describe('dayRangeInZone', () => {
  it('covers a single day from its start to the start of the next', () => {
    expect(dayRangeInZone('2026-11-21', '2026-11-21', NEW_YORK)).toEqual({
      gte: new Date('2026-11-21T05:00:00Z'),
      lt: new Date('2026-11-22T05:00:00Z'),
    });
  });

  it('includes the first and last days in full, across a clock change', () => {
    expect(dayRangeInZone('2026-10-31', '2026-11-02', NEW_YORK)).toEqual({
      gte: new Date('2026-10-31T04:00:00Z'),
      lt: new Date('2026-11-03T05:00:00Z'),
    });
  });

  it.each([
    ['23 hours on the spring clock change', '2026-03-08', 23],
    ['25 hours on the autumn clock change', '2026-11-01', 25],
    ['24 hours on other days', '2026-07-04', 24],
  ])('is %s', (_name, day, hours) => {
    expect(hoursIn(dayRangeInZone(day, day, NEW_YORK))).toBe(hours);
  });

  it('starts a day at 1am where the clocks skip midnight', () => {
    // Chile's clocks went from 23:59:59 on September 7 to 01:00 on September 8.
    const range = dayRangeInZone(
      '2024-09-08',
      '2024-09-08',
      'America/Santiago',
    );
    expect(range.gte).toEqual(new Date('2024-09-08T04:00:00Z'));
    expect(hoursIn(range)).toBe(23);
  });

  it.each(['Pacific/Kiritimati', 'Etc/GMT+12', 'Asia/Kathmandu'])(
    'has edges that fall on the right days in %s',
    (zone) => {
      const { gte, lt } = dayRangeInZone('2026-06-15', '2026-06-16', zone);
      const dayAt = (ms: number) => calendarDayInZone(new Date(ms), zone);
      expect(dayAt(gte.getTime() - 1)).toBe('2026-06-14');
      expect(dayAt(gte.getTime())).toBe('2026-06-15');
      expect(dayAt(lt.getTime() - 1)).toBe('2026-06-16');
      expect(dayAt(lt.getTime())).toBe('2026-06-17');
    },
  );

  it('ends no later than Prisma accepts, for a last day of 9999-12-31', () => {
    expect(dayRangeInZone('9999-12-31', '9999-12-31', NEW_YORK).lt).toEqual(
      new Date('9999-12-31T23:59:59.999Z'),
    );
  });

  it.each([
    ['0001-01-01', '0001-01-02'],
    ['0026-03-05', '0026-03-06'],
  ])('reads %s as that year, not 19xx or BC', (day, nextDay) => {
    expect(dayRangeInZone(day, day, 'UTC')).toEqual({
      gte: new Date(`${day}T00:00:00Z`),
      lt: new Date(`${nextDay}T00:00:00Z`),
    });
    expect(calendarDayInZone(new Date(`${day}T12:00:00Z`), 'UTC')).toBe(day);
  });

  it.each([
    '',
    '0000-01-01',
    '2026-02-30',
    '2026-2-3',
    '11/21/2026',
    '2026-11-21T00:00:00Z',
  ])('throws on %p, which is not a calendar day', (day) => {
    expect(() => dayRangeInZone(day, '2026-11-21', NEW_YORK)).toThrow(
      RangeError,
    );
    expect(() => dayRangeInZone('2026-11-21', day, NEW_YORK)).toThrow(
      RangeError,
    );
  });
});

// Setting process.env.TZ inside a Jest test doesn't reach Node's ICU, so each zone gets its own process.
describe('on a machine in another zone', () => {
  const source = ts.transpileModule(
    readFileSync(join(__dirname, '../appTimeZone.ts'), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
  const script = `${source}
    console.log(JSON.stringify({
      machineOffset: new Date('2026-01-15T00:00:00Z').getTimezoneOffset(),
      day: exports.calendarDayInZone(new Date('2026-11-22T01:08:00Z'), '${NEW_YORK}'),
      range: exports.dayRangeInZone('2026-03-08', '2026-03-08', '${NEW_YORK}'),
    }));`;

  it.each([
    ['America/Los_Angeles', 480],
    ['UTC', 0],
    ['Pacific/Auckland', -780],
  ])('gives the same answers in %s', (zone, machineOffset) => {
    const output = execFileSync(process.execPath, ['-e', script], {
      env: { ...process.env, TZ: zone },
      encoding: 'utf8',
    });
    expect(JSON.parse(output)).toEqual({
      machineOffset,
      day: '2026-11-21',
      range: {
        gte: '2026-03-08T05:00:00.000Z',
        lt: '2026-03-09T04:00:00.000Z',
      },
    });
  });
});
