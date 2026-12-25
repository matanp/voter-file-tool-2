"use client";

import * as React from "react";
import {
  BaseCombobox,
  useComboboxInitialValues,
  type ComboboxItem,
} from "./BaseCombobox";
import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";

export interface ComboboxDropdownProps {
  items: ComboboxItem[];
  initialValue?: string;
  displayLabel: string;
  /** Not called when the chosen item is picked again. Clearing sends "". */
  onSelect: (value: string) => void;
  /**
   * Set where the field may be left empty: names a Clear button that shows
   * beside a chosen value, such as "Clear user". Start it with "Clear", the
   * button's visible text.
   */
  clearLabel?: string;
  /** Replaces the button's default width, for long labels. */
  widthClassName?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  id?: string;
  /** Set inside a dialog or drawer; see `BaseCombobox`. */
  modal?: boolean;
  disabled?: boolean;
}

/**
 * Single-select combobox dropdown component.
 * Allows users to select one option from a filtered list.
 */
export function ComboboxDropdown({
  items,
  initialValue,
  displayLabel,
  onSelect,
  clearLabel,
  widthClassName,
  ariaLabel,
  ariaDescribedBy,
  id,
  modal,
  disabled,
}: ComboboxDropdownProps) {
  const { values, setValues } = useComboboxInitialValues(
    initialValue ?? "",
    items,
  );
  const value = values[0] ?? "";

  const valueDisplayText = value
    ? (items.find((item) => item.value === value)?.label ?? displayLabel)
    : displayLabel;

  const handleSelect = (currentValue: string) => {
    if (currentValue === value) return;
    setValues([currentValue]);
    onSelect(currentValue);
  };

  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const handleClear = () => {
    // The Clear button is about to go, and the focus with it.
    triggerRef.current?.focus();
    setValues([]);
    onSelect("");
  };

  const combobox = (
    <BaseCombobox
      triggerRef={triggerRef}
      items={items}
      displayLabel={displayLabel}
      buttonClassName={cn(
        widthClassName,
        valueDisplayText &&
          valueDisplayText.length > 22 &&
          "text-xs font-semibold",
      )}
      onItemSelect={handleSelect}
      isItemSelected={(itemValue) => itemValue === value}
      ariaLabel={ariaLabel}
      ariaDescribedBy={ariaDescribedBy}
      id={id}
      modal={modal}
      disabled={disabled}
    >
      {value && clearLabel ? (
        // Uncut, a long value runs over the Clear button.
        <span className="truncate" title={valueDisplayText}>
          {valueDisplayText}
        </span>
      ) : (
        valueDisplayText
      )}
    </BaseCombobox>
  );
  if (!clearLabel) return combobox;

  return (
    <div className="inline-flex items-center gap-1">
      {combobox}
      {value && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={clearLabel}
          disabled={disabled}
          onClick={handleClear}
        >
          Clear
        </Button>
      )}
    </div>
  );
}
