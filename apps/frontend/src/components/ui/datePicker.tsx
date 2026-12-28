"use client";

import * as React from "react";
import { CalendarIcon } from "@radix-ui/react-icons";
import { format, getDaysInMonth, parseISO, startOfMonth } from "date-fns";
import type { CaptionProps } from "react-day-picker";
import {
  calendarDateFromPicker,
  type CalendarDate,
} from "@voter-file-tool/shared-validators";

import { cn } from "~/lib/utils";
import { formatTypedDate, hasWholeYear, parseTypedDate } from "~/lib/typedDate";
import { Button } from "~/components/ui/button";
import { Calendar } from "~/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select";
import { CONTROL_CLASS, CONTROL_RING } from "./controlStyles";
import { usePlaced } from "./usePlaced";

export interface DatePickerProps {
  initialValue?: CalendarDate;
  /**
   * Called with the day, once the field holds a date in
   * range, typed or picked; with undefined when it is emptied or stops holding
   * one, so a half-typed date never stands in for the last good one. Typing
   * 11/3/2026 passes through 11/3/20, so 2020 is reported for a moment.
   */
  onChange: (day: CalendarDate | undefined) => void;
  /** Names the field. */
  ariaLabel?: string;
  /** The last year offered. Defaults to the current year. */
  latestYear?: number;
  id?: string;
}

/** Marks the field while it holds text that is no date in range. */
export const UNREADABLE_DATE_ATTR = "data-unreadable-date";

const YEARS_BACK = 125;

const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Date(0, i).toLocaleString("default", { month: "long" }),
);

/** `date`'s day in another month, or that month's last day when it is shorter. */
function moveToMonth(date: Date, year: number, month: number): Date {
  const lastDay = getDaysInMonth(new Date(year, month));
  return new Date(year, month, Math.min(date.getDate(), lastDay));
}

interface CaptionContextValue {
  years: number[];
  onMonthPicked: (year: number, month: number) => void;
}

const CaptionContext = React.createContext<CaptionContextValue>({
  years: [],
  onMonthPicked: () => undefined,
});

function MonthYearCaption({ id, displayMonth }: CaptionProps) {
  const { years, onMonthPicked } = React.useContext(CaptionContext);
  const year = displayMonth.getFullYear();
  const month = displayMonth.getMonth();

  return (
    // Sticky, so it stays in reach when a short screen makes the calendar scroll.
    // Above the days, which raise themselves to z-20 on focus.
    <div className="sticky top-0 z-30 flex justify-center gap-2 bg-white py-2 dark:bg-slate-950">
      <span id={id} className="sr-only">
        {MONTHS[month]} {year}
      </span>
      <Select
        value={month.toString()}
        onValueChange={(value) => onMonthPicked(year, Number(value))}
      >
        <SelectTrigger aria-label="Month">
          <SelectValue>{MONTHS[month]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {MONTHS.map((name, index) => (
            <SelectItem key={name} value={index.toString()}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={year.toString()}
        onValueChange={(value) => onMonthPicked(Number(value), month)}
      >
        <SelectTrigger aria-label="Year">
          <SelectValue>{year}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {years.map((option) => (
            <SelectItem key={option} value={option.toString()}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

// An inline component would be a new type on every render, which remounts the
// selects and drops the focus from the one in use.
const CALENDAR_COMPONENTS = { Caption: MonthYearCaption };

const SHOWN = "MM/dd/yyyy";
/** Local midnight of `day`, which `parseISO` gives a date with no time. */
const toLocalDate = (day: CalendarDate) => parseISO(day);
const shownText = (day: CalendarDate | undefined) =>
  day ? format(toLocalDate(day), SHOWN) : "";

/**
 * One typed date field with a calendar button. Typing adds the slashes and
 * leading zeros; a two-digit year is read at once and written out when the field
 * is left.
 */
export const DatePicker: React.FC<DatePickerProps> = ({
  initialValue,
  onChange,
  ariaLabel = "Select date",
  latestYear,
  id,
}) => {
  const [text, setText] = React.useState(() => shownText(initialValue));
  const [shownMonth, setShownMonth] = React.useState(() =>
    initialValue ? toLocalDate(initialValue) : new Date(),
  );
  const [isOpen, setIsOpen] = React.useState(false);
  const [left, setLeft] = React.useState(false);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const calendarRef = React.useRef<HTMLDivElement>(null);
  const calendarPlaced = usePlaced(isOpen, calendarRef, buttonRef);
  React.useEffect(() => {
    const calendar = calendarRef.current;
    if (
      calendarPlaced &&
      calendar &&
      !calendar.contains(document.activeElement)
    )
      focusDay(calendar);
  }, [calendarPlaced]);
  const fallbackId = React.useId();
  const inputId = id ?? fallbackId;
  const errorId = `${inputId}-error`;

  const currentYear = new Date().getFullYear();
  const firstYear = currentYear - YEARS_BACK;
  const lastYear = latestYear ?? currentYear;
  const firstDay = new Date(firstYear, 0, 1);
  const lastDay = new Date(lastYear, 11, 31);
  const inRange = (d: Date) => d >= firstDay && d <= lastDay;

  const typed = parseTypedDate(text, lastDay);
  const date = typed && inRange(typed) ? typed : undefined;

  // The value last sent to onChange or received in initialValue.
  const reported = React.useRef<CalendarDate | undefined>(initialValue);
  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;
  const report = (picked: Date | undefined) => {
    const next = picked && calendarDateFromPicker(picked);
    if (next === reported.current) return;
    reported.current = next;
    onChangeRef.current(next);
  };

  // A new value from the caller replaces the text, but its echo of what was
  // just reported doesn't, so a half-typed date stays as typed.
  React.useEffect(() => {
    if (initialValue === reported.current) return;
    reported.current = initialValue;
    setText(shownText(initialValue));
    if (initialValue) setShownMonth(toLocalDate(initialValue));
  }, [initialValue]);

  const write = (nextText: string) => {
    setText(nextText);
    setLeft(false);
    const d = parseTypedDate(nextText, lastDay);
    report(d && inRange(d) ? d : undefined);
  };

  const choose = (d: Date) => {
    write(format(d, SHOWN));
    setShownMonth(d);
  };

  const error =
    !text.trim() || !left
      ? undefined
      : !typed
        ? "Enter the date as MM/DD/YYYY."
        : !date
          ? `Enter a date from ${firstYear} to ${lastYear}.`
          : undefined;

  const caption: CaptionContextValue = {
    years: Array.from(
      { length: lastYear - firstYear + 1 },
      (_, i) => lastYear - i,
    ),
    onMonthPicked: (year, month) =>
      choose(moveToMonth(date ?? startOfMonth(shownMonth), year, month)),
  };

  return (
    <div className="w-full min-w-0">
      <div className="relative">
        <input
          id={inputId}
          type="text"
          value={text}
          placeholder="MM/DD/YYYY"
          autoComplete="off"
          inputMode="numeric"
          aria-label={ariaLabel}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={cn(CONTROL_CLASS, "pr-11 placeholder:text-slate-500")}
          {...(text.trim() && !date ? { [UNREADABLE_DATE_ATTR]: "" } : {})}
          onChange={(event) => {
            const { value: next, selectionStart } = event.target;
            const { inputType } = event.nativeEvent as Partial<InputEvent>;
            const deleting = inputType
              ? inputType.startsWith("delete")
              : next.length < text.length;
            // Formatting a deletion would put back what was deleted, and an
            // edit in the middle would move the cursor.
            write(
              !deleting && selectionStart === next.length
                ? formatTypedDate(next)
                : next,
            );
          }}
          onBlur={() => {
            if (date) setText(format(date, SHOWN));
            setLeft(true);
          }}
        />
        <Popover
          open={isOpen}
          onOpenChange={(open) => {
            // Arrow keys may have left the calendar on another month.
            if (open) setShownMonth(date ?? new Date());
            setIsOpen(open);
          }}
        >
          <PopoverTrigger asChild>
            <Button
              ref={buttonRef}
              type="button"
              variant="ghost"
              size="icon"
              className={cn(
                "absolute right-0.5 top-1/2 h-8 w-9 -translate-y-1/2 text-slate-600",
                CONTROL_RING,
              )}
              aria-label={`${ariaLabel}: open calendar`}
              aria-expanded={isOpen}
              aria-haspopup="dialog"
            >
              <CalendarIcon className="h-4 w-4" aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            ref={calendarRef}
            // The scroll padding keeps a focused day out from under the sticky caption.
            className="max-h-[var(--radix-popover-content-available-height)] w-auto scroll-pt-14 overflow-y-auto p-0"
            align="end"
            collisionPadding={8}
            aria-label={ariaLabel}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => {
              // Radix leaves the focus alone after a click outside, which a
              // click on the button to close counts as, and it still remembers
              // that click after a quick reopen.
              event.preventDefault();
              if (document.activeElement === document.body)
                buttonRef.current?.focus({ preventScroll: true });
            }}
          >
            <CaptionContext.Provider value={caption}>
              <Calendar
                mode="single"
                selected={date}
                month={shownMonth}
                onMonthChange={setShownMonth}
                fromDate={firstDay}
                toDate={lastDay}
                // The first argument is undefined when the selected day is clicked again.
                onSelect={(_, clickedDay) => {
                  choose(clickedDay);
                  setIsOpen(false);
                }}
                showOutsideDays={false}
                components={CALENDAR_COMPONENTS}
              />
            </CaptionContext.Provider>
          </PopoverContent>
        </Popover>
      </div>
      {/* Always takes its line: it fills in as the field is left, often by a
          press on a button below, which would miss if the button moved. */}
      <p
        id={errorId}
        className={cn(
          "mt-1.5 min-h-5 text-sm",
          error ? "text-danger-fg" : "text-slate-600",
        )}
      >
        {error ??
          // Not for a two-digit year still being typed: "11/3/20" may become 2026.
          (date &&
            (left || hasWholeYear(text)) &&
            format(date, "EEEE, MMMM d, yyyy"))}
      </p>
    </div>
  );
};

/**
 * Focuses the calendar's chosen day, or today, and scrolls a calendar that a
 * short screen cuts off just enough to show it. Its own scroll, not
 * `scrollIntoView`, which would pan a pinch-zoomed page too.
 */
function focusDay(content: HTMLElement) {
  const day = content.querySelector<HTMLElement>(
    '[role="gridcell"][tabindex="0"]',
  );
  if (!day) return;
  day.focus({ preventScroll: true });
  const below =
    day.getBoundingClientRect().bottom - content.getBoundingClientRect().bottom;
  if (below > 0) content.scrollTop += below + 8;
}
