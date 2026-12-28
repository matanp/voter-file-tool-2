import React from "react";
import type { CalendarDate } from "@voter-file-tool/shared-validators";
import { DatePicker } from "~/components/ui/datePicker";

interface SingleDatePickerProps {
  singleDate?: CalendarDate;
  onDateChange: (date: CalendarDate | undefined) => void;
  ariaLabel?: string;
}

/**
 * SingleDatePicker component for single date selection.
 * Shows a simple date picker without extension toggles.
 */
export const SingleDatePicker: React.FC<SingleDatePickerProps> = ({
  singleDate,
  onDateChange,
  ariaLabel = "Select date of birth",
}) => {
  return (
    <DatePicker
      initialValue={singleDate}
      onChange={onDateChange}
      ariaLabel={ariaLabel}
    />
  );
};
