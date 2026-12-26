import type { CommitteeTerm } from "@prisma/client";
import {
  calendarDateFromDb,
  type CalendarDate,
} from "@voter-file-tool/shared-validators";

/** A term as `/api/admin/terms` returns it. */
export type CommitteeTermResponse = Omit<
  CommitteeTerm,
  "startDate" | "endDate" | "createdAt"
> & {
  startDate: CalendarDate;
  endDate: CalendarDate;
  createdAt: string;
};

export function toCommitteeTermResponse(
  term: CommitteeTerm,
): CommitteeTermResponse {
  return {
    ...term,
    startDate: calendarDateFromDb(term.startDate),
    endDate: calendarDateFromDb(term.endDate),
    createdAt: term.createdAt.toISOString(),
  };
}
