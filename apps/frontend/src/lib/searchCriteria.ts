import {
  calendarDateSchema,
  formatCalendarDate,
  type CalendarDate,
} from "@voter-file-tool/shared-validators";
import type {
  BaseSearchField,
  DateOfBirthValue,
  DateRange,
  SearchField,
} from "~/types/searchFields";
import { SearchFieldProcessor } from "~/lib/searchFieldProcessor";

/** "First Name" → "First name"; acronyms such as "ID" stay. */
const sentenceCase = (label: string) =>
  label
    .split(" ")
    .map((word, i) =>
      i === 0 || word === word.toUpperCase() ? word : word.toLowerCase(),
    )
    .join(" ");

const day = (date: CalendarDate) => formatCalendarDate(date, "numeric");

function formatRange({ startDate: start, endDate: end }: DateRange): string {
  if (start && end) return `${day(start)} – ${day(end)}`;
  if (start) return `${day(start)} or later`;
  if (end) return `${day(end)} or earlier`;
  return "";
}

function formatDateOfBirth(value: DateOfBirthValue): string {
  if (value.mode === "range") return formatRange(value.range ?? {});
  const { singleDate, extendBefore, extendAfter } = value;
  if (!singleDate || (extendBefore && extendAfter)) return "";
  if (!extendBefore && !extendAfter) return day(singleDate);
  return formatRange(
    extendBefore ? { endDate: singleDate } : { startDate: singleDate },
  );
}

function criterion(field: BaseSearchField): string | null {
  const { value } = field;
  if (!SearchFieldProcessor.isValidValue(value)) return null;
  const label = sentenceCase(field.displayName);
  if (value === true) return label;

  let text: string;
  if (field.type === "DateTime") {
    const date = calendarDateSchema.safeParse(value).data;
    text = date ? day(date) : "";
  } else if (typeof value === "object" && !Array.isArray(value)) {
    text = "mode" in value ? formatDateOfBirth(value) : formatRange(value);
  } else {
    text = SearchFieldProcessor.formatForDisplay(value);
  }
  return text === "" ? null : `${label}: ${text}`;
}

/** The submitted search, one text per filled field: "Last name: Sample". */
export function searchCriteria(rows: SearchField[]): string[] {
  return rows
    .flatMap((row) => (row.compoundType ? row.fields : [row]))
    .map(criterion)
    .filter((text) => text !== null);
}
