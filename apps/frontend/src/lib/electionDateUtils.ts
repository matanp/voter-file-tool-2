import type { ElectionDate } from "@prisma/client";
import {
  calendarDateFromDb,
  type CalendarDate,
} from "@voter-file-tool/shared-validators";
import { instantCalendarDay } from "~/lib/dateUtils";

/** An election date as the API, the audit log and the browser hold it. */
export type ElectionDay = Omit<ElectionDate, "date"> & { date: CalendarDate };

export function toElectionDay(row: ElectionDate): ElectionDay {
  return { ...row, date: calendarDateFromDb(row.date) };
}

/** Oldest first. */
export function sortElectionDates<T extends { date: CalendarDate }>(
  dates: T[],
): T[] {
  return [...dates].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
}

/**
 * The primaries a designating petition may name: those on or after today's
 * calendar day in the App Time Zone, oldest first.
 */
export function upcomingPrimaries<
  T extends { date: CalendarDate; isPrimary: boolean },
>(dates: T[], now: Date = new Date()): T[] {
  const today = instantCalendarDay(now);
  return sortElectionDates(dates).filter(
    ({ date, isPrimary }) => isPrimary && date >= today,
  );
}
