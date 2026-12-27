"use client";

import * as React from "react";
import { ChipRemoveButton } from "~/components/ui/ChipRemoveButton";

import { cn } from "~/lib/utils";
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
 * Choosing several from a searchable list. The field says how many are chosen,
 * and each chosen one shows as a chip below it.
 */
export function MultiSelectCombobox({
  items,
  initialValues = [],
  displayLabel,
  onSelect,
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

  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <BaseCombobox
        items={items}
        displayLabel={displayLabel}
        placeholder={`Search ${displayLabel}`}
        onItemSelect={handleSelect}
        staysOpen
        onOpenChange={onOpenChange}
        isItemSelected={(itemValue) => values.includes(itemValue)}
        ariaLabel={ariaLabel}
        ariaDescribedBy={ariaDescribedBy}
        defaultOpen={defaultOpen}
      >
        <span
          className={cn(
            "truncate text-left",
            !values.length && "text-slate-500",
          )}
        >
          {values.length ? `${values.length} chosen` : displayLabel}
        </span>
      </BaseCombobox>

      {badgeValues.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {badgeValues.map((value) => {
            const label = getLabel(value);
            return (
              <li key={value} className="max-w-full">
                <Badge
                  variant="secondary"
                  hoverable={false}
                  className="max-w-full px-2 py-1 text-xs"
                >
                  <span className="truncate">{label}</span>
                  <ChipRemoveButton
                    label={label}
                    onRemove={() => handleRemoveValue(value)}
                  />
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
