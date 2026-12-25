"use client";

import * as React from "react";
import { ChipRemoveButton } from "~/components/ui/ChipRemoveButton";

import {
  SEARCH_DROPDOWN_MIN_HEIGHT,
  SEARCH_BADGE_CONTAINER_MAX_WIDTH,
} from "~/lib/constants/sizing";
import { Badge } from "~/components/ui/badge";
import {
  BaseCombobox,
  useComboboxInitialValues,
  type ComboboxItem,
} from "./BaseCombobox";

export interface MultiSelectComboboxProps {
  items: ComboboxItem[];
  initialValues?: string[];
  displayLabel: string;
  onSelect: (values: string[]) => void;
  maxDisplayItems?: number;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  /** Show the list as soon as the combobox mounts. */
  defaultOpen?: boolean;
}

/**
 * Multi-select combobox dropdown component.
 * Allows users to select multiple options from a filtered list with badge display.
 */
export function MultiSelectCombobox({
  items,
  initialValues = [],
  displayLabel,
  onSelect,
  maxDisplayItems = 3,
  ariaLabel,
  ariaDescribedBy,
  defaultOpen,
}: MultiSelectComboboxProps) {
  const { values, setValues } = useComboboxInitialValues(initialValues, items);

  const labelsByValue = React.useMemo(
    () => new Map(items.map((item) => [item.value, item.label])),
    [items],
  );

  // Helper function to get label with fallback to prevent "undefined" display
  const getLabel = (value: string) => labelsByValue.get(value) ?? value;

  const handleSelect = (currentValue: string) => {
    const newValues = values.includes(currentValue)
      ? values.filter((value) => value !== currentValue)
      : [...values, currentValue];

    setValues(newValues);
    onSelect(newValues);
  };

  const handleRemoveValue = (valueToRemove: string) => {
    const newValues = values.filter((value) => value !== valueToRemove);
    setValues(newValues);
    onSelect(newValues);
  };

  const getDisplayText = () => {
    if (values.length === 0) {
      return displayLabel;
    }

    if (values.length <= maxDisplayItems) {
      return values.map(getLabel).join(", ");
    }

    const displayedValues = values
      .slice(0, maxDisplayItems)
      .map(getLabel)
      .join(", ");

    return `${displayedValues} +${values.length - maxDisplayItems} more`;
  };

  return (
    <div className="flex flex-col gap-2">
      <BaseCombobox
        items={items}
        displayLabel={displayLabel}
        placeholder={`Search ${displayLabel}`}
        buttonClassName={SEARCH_DROPDOWN_MIN_HEIGHT}
        onItemSelect={handleSelect}
        staysOpen
        isItemSelected={(itemValue) => values.includes(itemValue)}
        ariaLabel={ariaLabel}
        ariaDescribedBy={ariaDescribedBy}
        defaultOpen={defaultOpen}
      >
        <span className="truncate text-left">{getDisplayText()}</span>
      </BaseCombobox>

      {/* Display selected values as badges */}
      {values.length > 0 && (
        <div
          className={`flex flex-wrap gap-1 ${SEARCH_BADGE_CONTAINER_MAX_WIDTH}`}
        >
          {values.slice(0, maxDisplayItems).map((value) => {
            const label = getLabel(value);
            return (
              <Badge
                key={value}
                variant="secondary"
                className="text-xs px-2 py-1"
              >
                {label}
                <ChipRemoveButton
                  label={label}
                  onRemove={() => handleRemoveValue(value)}
                />
              </Badge>
            );
          })}
          {values.length > maxDisplayItems && (
            <Badge variant="outline" className="text-xs px-2 py-1">
              +{values.length - maxDisplayItems} more
            </Badge>
          )}
        </div>
      )}
    </div>
  );
}
