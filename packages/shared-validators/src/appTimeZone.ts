/**
 * The App Time Zone, the county party's zone, unless the frontend's `NEXT_PUBLIC_APP_TIME_ZONE`
 * overrides it. The report server always uses this one: an override doesn't reach it.
 */
export const DEFAULT_APP_TIME_ZONE = 'America/New_York';

const DAY_MS = 24 * 60 * 60 * 1000;

/** One formatter per zone: they're costly to build. */
const dayFormatters = new Map<string, Intl.DateTimeFormat>();

function dayFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dayFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
    dayFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** The calendar day `instant` falls on in `timeZone`, as that day's UTC midnight. */
function dayAsUtcMidnight(instant: Date, timeZone: string): Date {
  const parts = dayFormatter(timeZone).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  const midnight = new Date(0);
  // setUTCFullYear, not Date.UTC, which would remap years 0-99 to 19xx.
  midnight.setUTCFullYear(part('year'), part('month') - 1, part('day'));
  return midnight;
}

function parseDay(day: string): Date {
  const midnight = new Date(`${day}T00:00:00.000Z`);
  // The round trip refuses days that would roll over, such as 2026-02-30.
  if (
    isNaN(midnight.getTime()) ||
    midnight.toISOString().slice(0, 10) !== day
  ) {
    throw new RangeError(`Not a YYYY-MM-DD calendar day: "${day}"`);
  }
  return midnight;
}

/**
 * The first instant of a day in `timeZone`. Found by search because the clocks can change at
 * midnight, so a day needn't start at 00:00.
 */
function startOfDay(utcMidnight: number, timeZone: string): Date {
  // No zone is a full day from UTC, so the day starts between these two.
  let before = utcMidnight - DAY_MS;
  let reached = utcMidnight + DAY_MS;
  while (reached - before > 1) {
    const middle = Math.floor((before + reached) / 2);
    if (dayAsUtcMidnight(new Date(middle), timeZone).getTime() >= utcMidnight) {
      reached = middle;
    } else {
      before = middle;
    }
  }
  return new Date(reached);
}

/** The calendar day `instant` falls on in `timeZone`, as `YYYY-MM-DD`. */
export function calendarDayInZone(instant: Date, timeZone: string): string {
  return dayAsUtcMidnight(instant, timeZone).toISOString().slice(0, 10);
}

/**
 * The instants that `firstDay` to `lastDay` cover in `timeZone`, both days included in full, as a
 * Prisma date filter. Days are `YYYY-MM-DD`; anything else throws a `RangeError`.
 */
export function dayRangeInZone(
  firstDay: string,
  lastDay: string,
  timeZone: string,
): { gte: Date; lt: Date } {
  return {
    gte: startOfDay(parseDay(firstDay).getTime(), timeZone),
    lt: startOfDay(parseDay(lastDay).getTime() + DAY_MS, timeZone),
  };
}
