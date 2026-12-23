"use client";

import * as React from "react";
import { CalendarIcon } from "@radix-ui/react-icons";
import { format, getDaysInMonth, startOfMonth } from "date-fns";
import type { CaptionProps } from "react-day-picker";

import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import { SEARCH_DROPDOWN_WIDTH } from "~/lib/constants/sizing";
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

export interface DatePickerProps {
  initialValue?: Date;
  /** Called with local midnight of the chosen day. */
  onChange: (date: Date) => void;
  ariaLabel?: string;
  /** The last year offered. Defaults to the current year. */
  latestYear?: number;
}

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

export const DatePicker: React.FC<DatePickerProps> = ({
  initialValue,
  onChange,
  ariaLabel = "Select date",
  latestYear,
}) => {
  const [date, setDate] = React.useState<Date | undefined>(initialValue);
  const [shownMonth, setShownMonth] = React.useState(
    () => initialValue ?? new Date(),
  );
  const [isOpen, setIsOpen] = React.useState(false);
  const previousInitialValueRef = React.useRef<Date | undefined>(initialValue);

  const currentYear = new Date().getFullYear();
  const firstYear = currentYear - YEARS_BACK;
  const lastYear = latestYear ?? currentYear;

  const choose = (newDate: Date) => {
    setDate(newDate);
    setShownMonth(newDate);
  };

  // Sync internal state with initialValue prop changes
  React.useEffect(() => {
    const previousTime = previousInitialValueRef.current?.getTime();
    const newTime = initialValue?.getTime();

    if (previousTime !== newTime) {
      setDate(initialValue);
      if (initialValue) setShownMonth(initialValue);
      previousInitialValueRef.current = initialValue;
    }
  }, [initialValue]);

  // Use ref to store stable onChange callback
  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;

  React.useEffect(() => {
    if (date) {
      onChangeRef.current(date);
    }
  }, [date]);

  // On a short screen the calendar scrolls. It gets the focus before it is given
  // its height, so the focused day can still be out of view.
  const contentRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() =>
      contentRef.current
        ?.querySelector('[role="gridcell"][aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  const caption: CaptionContextValue = {
    years: Array.from(
      { length: lastYear - firstYear + 1 },
      (_, i) => lastYear - i,
    ),
    onMonthPicked: (year, month) =>
      choose(moveToMonth(date ?? startOfMonth(shownMonth), year, month)),
  };

  const buttonText = date ? format(date, "PPP") : "Pick a date";

  return (
    <Popover
      open={isOpen}
      onOpenChange={(open) => {
        // Arrow keys may have left the calendar on another month.
        if (open && date) setShownMonth(date);
        setIsOpen(open);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant={"outline"}
          className={cn(
            `${SEARCH_DROPDOWN_WIDTH} justify-start text-left font-normal`,
            !date && "text-muted-foreground",
          )}
          aria-label={`${ariaLabel}: ${buttonText}`}
          aria-expanded={isOpen}
          aria-haspopup="dialog"
        >
          <CalendarIcon className="mr-2 h-4 w-4" aria-hidden="true" />
          {buttonText}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        // The scroll padding keeps a focused day out from under the sticky caption.
        className="max-h-[var(--radix-popover-content-available-height)] w-auto scroll-pt-14 overflow-y-auto p-0"
        align="start"
        collisionPadding={8}
        aria-label={ariaLabel}
      >
        <CaptionContext.Provider value={caption}>
          <Calendar
            mode="single"
            selected={date}
            month={shownMonth}
            onMonthChange={setShownMonth}
            fromDate={new Date(firstYear, 0, 1)}
            toDate={new Date(lastYear, 11, 31)}
            // The first argument is undefined when the selected day is clicked again.
            onSelect={(_, clickedDay) => {
              choose(clickedDay);
              setIsOpen(false);
            }}
            showOutsideDays={false}
            initialFocus
            components={CALENDAR_COMPONENTS}
          />
        </CaptionContext.Provider>
      </PopoverContent>
    </Popover>
  );
};
