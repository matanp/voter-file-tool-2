import { APP_TIME_ZONE } from "./appTimeZone";

/**
 * Safely parses calendar dates, avoiding timezone pitfalls.
 *
 * The main issue: new Date('YYYY-MM-DD') is parsed as UTC midnight,
 * which can shift to the previous day when converted to local time.
 *
 * This function handles YYYY-MM-DD dates by constructing them at noon UTC
 * to avoid DST edge cases, ensuring the date components remain correct.
 */
export function parseCalendarDate(dateString?: string | null): Date | null {
  if (!dateString) return null;

  // Handle YYYY-MM-DD precisely
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (m) {
    const y = Number(m[1]),
      mo = Number(m[2]) - 1,
      d = Number(m[3]);
    // Construct at noon UTC to avoid DST edge cases, then normalize to midnight if needed
    return new Date(Date.UTC(y, mo, d, 12, 0, 0));
  }

  // For other formats, fall back to standard parsing
  const d = new Date(dateString);
  return isNaN(d.getTime()) ? null : d;
}

export type ParsedDateRange =
  | { ok: true; start: Date; end: Date }
  | { ok: false; error: string };

/**
 * Parses start/end calendar dates and requires end to be after start.
 */
export function parseTermDateRange(
  startDate: string,
  endDate: string,
): ParsedDateRange {
  const start = parseCalendarDate(startDate);
  const end = parseCalendarDate(endDate);
  if (!start || !end) {
    return { ok: false, error: "Invalid start or end date" };
  }
  if (end.getTime() <= start.getTime()) {
    return { ok: false, error: "End date must be after start date" };
  }
  return { ok: true, start, end };
}

/**
 * Turns a date picked in the browser into the calendar day the user saw, as
 * UTC midnight ("1960-12-12T00:00:00.000Z"). Pickers return a local Date that
 * carries the current time of day; only its local year, month and day count.
 */
export function pickedDayToUtcIso(date: Date): string {
  const day = new Date(0);
  // setUTCFullYear, not Date.UTC, which would remap years 0-99 to 19xx.
  day.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
  return day.toISOString();
}

/**
 * Formats a Date as YYYY-MM-DD using UTC calendar parts for date inputs.
 */
export function formatCalendarDateForForm(date: Date | string): string {
  const value = typeof date === "string" ? new Date(date) : date;
  if (isNaN(value.getTime())) {
    return "";
  }
  const year = value.getUTCFullYear();
  const month = (value.getUTCMonth() + 1).toString().padStart(2, "0");
  const day = value.getUTCDate().toString().padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Formats a Date for display using UTC calendar parts (e.g. "Jan 1, 2026").
 */
export function formatCalendarDateForDisplay(date: Date | string): string {
  const value = typeof date === "string" ? new Date(date) : date;
  if (isNaN(value.getTime())) {
    return "";
  }
  return value.toLocaleDateString("en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Formats a Calendar Date as numeric US month/day/year using UTC calendar
 * parts (e.g. "3/5/1972"). Use this to display DOB, registration dates, and
 * dates saved from a date input (meetings, primaries): they're stored at UTC
 * midnight, so formatting them in the viewer's time zone shows the day before
 * anywhere west of UTC.
 */
export function formatCalendarDateNumeric(date: Date | string): string {
  const value = typeof date === "string" ? new Date(date) : date;
  if (isNaN(value.getTime())) {
    return "";
  }
  return value.toLocaleDateString("en-US", { timeZone: "UTC" });
}

const instantFormatters = new Map<string, Intl.DateTimeFormat>();

/** One cached formatter per zone and style; the options never vary per call. */
function instantFormatter(
  style: "short" | "numeric" | "dateTime",
  timeZone: string,
): Intl.DateTimeFormat {
  const key = `${style}|${timeZone}`;
  let formatter = instantFormatters.get(key);
  if (!formatter) {
    const options: Intl.DateTimeFormatOptions =
      style === "short"
        ? { year: "numeric", month: "short", day: "numeric" }
        : style === "numeric"
          ? { year: "numeric", month: "numeric", day: "numeric" }
          : {
              year: "numeric",
              month: "numeric",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
              timeZoneName: "short",
            };
    formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
    instantFormatters.set(key, formatter);
  }
  return formatter;
}

function formatInstant(
  instant: Date | string,
  style: "short" | "numeric" | "dateTime",
  timeZone: string,
): string {
  const value = typeof instant === "string" ? new Date(instant) : instant;
  if (isNaN(value.getTime())) {
    return "";
  }
  return instantFormatter(style, timeZone).format(value);
}

/**
 * The calendar day of an Instant (e.g. when a request was submitted) in the
 * App Time Zone, "Jan 1, 2026". Unlike `formatCalendarDateForDisplay`, not
 * UTC: a request submitted at 9pm Eastern shows that day, not the next. Not
 * the runtime's zone either, so a server in UTC and the browser print the
 * same day.
 */
export function formatInstantDateForDisplay(
  instant: Date | string,
  timeZone: string = APP_TIME_ZONE,
): string {
  return formatInstant(instant, "short", timeZone);
}

/** As `formatInstantDateForDisplay`, but numeric: "1/1/2026". For tables. */
export function formatInstantDateNumeric(
  instant: Date | string,
  timeZone: string = APP_TIME_ZONE,
): string {
  return formatInstant(instant, "numeric", timeZone);
}

/**
 * An Instant's date and time of day in the App Time Zone, named so a viewer
 * elsewhere can tell: "1/1/2026, 9:05 PM EST".
 */
export function formatInstantDateTime(
  instant: Date | string,
  timeZone: string = APP_TIME_ZONE,
): string {
  return formatInstant(instant, "dateTime", timeZone);
}
