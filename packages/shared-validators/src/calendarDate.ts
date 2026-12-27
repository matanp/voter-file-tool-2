import { z } from 'zod';

/** For stored values and responses. Any year; use a schema below for input. */
export const calendarDateSchema = z.iso.date().brand<'CalendarDate'>();

/** A day with no time or zone, `YYYY-MM-DD`. Compare and sort with `<` and `>`. */
export type CalendarDate = z.infer<typeof calendarDateSchema>;

function calendarDateInput(firstYear: number, lastYear: number) {
  return z.iso
    .date({
      error: ({ input }) =>
        input === undefined || input === ''
          ? 'Date is required'
          : 'Use a real date, such as 2026-11-03',
      abort: true,
    })
    .refine((day) => day >= `${firstYear}-01-01` && day <= `${lastYear}-12-31`, {
      error: `Use a year from ${firstYear} to ${lastYear}`,
    })
    .brand<'CalendarDate'>();
}

/** For dates people enter: terms, meetings, elections, primaries, resignations, report dates. */
export const adminDateSchema = calendarDateInput(2000, 2100);

/** For voter searches, which reach back to the oldest birth dates on file. */
export const voterSearchDateSchema = calendarDateInput(1800, 2100);

function toCalendarDate(text: string): CalendarDate {
  const parsed = calendarDateSchema.safeParse(text);
  if (!parsed.success) throw new RangeError(`Not a calendar date: "${text}"`);
  return parsed.data;
}

const ISO_INPUT = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const US_INPUT = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/**
 * Reads `YYYY-MM-DD` or `M/D/YYYY`, padded or not; null for anything else, impossible days
 * included. It has no year limit, so check the result with `adminDateSchema`.
 */
export function parseCalendarDateInput(text: string): CalendarDate | null {
  const trimmed = text.trim();
  const iso = ISO_INPUT.exec(trimmed);
  const us = US_INPUT.exec(trimmed);
  const [year, month, day] = iso
    ? [iso[1], iso[2], iso[3]]
    : us
      ? [us[3], us[1], us[2]]
      : [];
  if (!year || !month || !day) return null;
  const parsed = calendarDateSchema.safeParse(
    `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`,
  );
  return parsed.success ? parsed.data : null;
}

/** The day someone picked: a picker's `Date` carries it in its local year, month and day. */
export function calendarDateFromPicker(date: Date): CalendarDate {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return toCalendarDate(`${year}-${month}-${day}`);
}

/** Reads a day from Prisma: the UTC day, whatever the time of day. */
export function calendarDateFromDb(date: Date): CalendarDate {
  return toCalendarDate(date.toISOString().split('T')[0] ?? '');
}

/** The UTC midnight Prisma stores a day as. */
export function calendarDateToDb(day: CalendarDate): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

const storedInstantSchema = z.iso.datetime({ offset: true });

/**
 * Reads a day from saved JSON, such as an audit row, which holds either `YYYY-MM-DD` or a full ISO
 * string whose UTC day is the date. Null for anything else.
 */
export function readStoredCalendarDate(
  value: string | null | undefined,
): CalendarDate | null {
  const day = calendarDateSchema.safeParse(value);
  if (day.success) return day.data;
  const instant = storedInstantSchema.safeParse(value);
  if (!instant.success) return null;
  const utcDay = new Date(instant.data).toISOString().split('T')[0];
  // An offset can move the UTC day outside years 0000 to 9999.
  return calendarDateSchema.safeParse(utcDay).data ?? null;
}

const formatter = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });

const FORMATTERS = {
  numeric: formatter({ year: 'numeric', month: 'numeric', day: 'numeric' }),
  medium: formatter({ year: 'numeric', month: 'short', day: 'numeric' }),
  long: formatter({ year: 'numeric', month: 'long', day: 'numeric' }),
  mediumWithWeekday: formatter({
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }),
  ordinal: formatter({ year: 'numeric', month: 'long', day: 'numeric' }),
};

export type CalendarDateStyle = keyof typeof FORMATTERS;

const ordinalRules = new Intl.PluralRules('en-US', { type: 'ordinal' });
const ORDINAL_SUFFIXES: Partial<Record<Intl.LDMLPluralRule, string>> = {
  one: 'st',
  two: 'nd',
  few: 'rd',
};

/**
 * - `numeric`: 3/5/1972, for tables and birth dates
 * - `medium`: Mar 5, 2026, for everything else
 * - `long`: March 5, 2026, for the sign-in sheet's meeting date only
 * - `ordinal`: March 5th, 2026, for petitions only
 * - `mediumWithWeekday`: Tue, Nov 3, 2026, for the bulk election preview, where the weekday shows
 *   up a mistyped date
 */
export function formatCalendarDate(
  day: CalendarDate,
  style: CalendarDateStyle,
): string {
  const date = calendarDateToDb(day);
  if (style !== 'ordinal') return FORMATTERS[style].format(date);
  return FORMATTERS.ordinal
    .formatToParts(date)
    .map(({ type, value }) =>
      type === 'day'
        ? `${value}${ORDINAL_SUFFIXES[ordinalRules.select(Number(value))] ?? 'th'}`
        : value,
    )
    .join('');
}
