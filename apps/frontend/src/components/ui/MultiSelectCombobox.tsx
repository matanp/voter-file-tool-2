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
 * The values to show as badges. They hold still while the list is open: a badge
 * coming or going can move the list, and the next click would hit another
 * option. They also wait for a pressed mouse button, whose press closed the
 * list, so what it is on doesn't move before the click.
 */
function useBadgeValues(values: string[], defaultOpen: boolean) {
  const [held, setHeld] = React.useState(defaultOpen ? values : null);
  const [open, setOpen] = React.useState(defaultOpen);
  const pressed = React.useRef(false);

  React.useEffect(() => {
    const press = () => {
      pressed.current = true;
    };
    const release = () => {
      pressed.current = false;
    };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
    };
  }, []);

  React.useEffect(() => {
    if (open) return;
    if (!pressed.current) {
      setHeld(null);
      return;
    }
    let timer: number | undefined;
    // The click comes after pointerup.
    const showCurrent = () => {
      timer = window.setTimeout(() => setHeld(null));
    };
    window.addEventListener("pointerup", showCurrent, { once: true });
    window.addEventListener("pointercancel", showCurrent, { once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerup", showCurrent);
      window.removeEventListener("pointercancel", showCurrent);
    };
  }, [open]);

  const onOpenChange = (nextOpen: boolean) => {
    if (nextOpen) setHeld(values);
    setOpen(nextOpen);
  };

  return { badgeValues: held ?? values, onOpenChange };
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
  defaultOpen = false,
}: MultiSelectComboboxProps) {
  const { values, setValues } = useComboboxInitialValues(initialValues, items);
  const { badgeValues, onOpenChange } = useBadgeValues(values, defaultOpen);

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
        onOpenChange={onOpenChange}
        isItemSelected={(itemValue) => values.includes(itemValue)}
        ariaLabel={ariaLabel}
        ariaDescribedBy={ariaDescribedBy}
        defaultOpen={defaultOpen}
      >
        <span className="truncate text-left">{getDisplayText()}</span>
      </BaseCombobox>

      {/* Display selected values as badges */}
      {badgeValues.length > 0 && (
        <div
          className={`flex flex-wrap gap-1 ${SEARCH_BADGE_CONTAINER_MAX_WIDTH}`}
        >
          {badgeValues.slice(0, maxDisplayItems).map((value) => {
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
          {badgeValues.length > maxDisplayItems && (
            <Badge variant="outline" className="text-xs px-2 py-1">
              +{badgeValues.length - maxDisplayItems} more
            </Badge>
          )}
        </div>
      )}
    </div>
  );
}
