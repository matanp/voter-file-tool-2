"use client";

import * as React from "react";
import { CaretSortIcon, CheckIcon } from "@radix-ui/react-icons";

import { cn, reconcileInitialValues } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import {
  SEARCH_DROPDOWN_WIDTH,
  SEARCH_POPOVER_WIDTH,
} from "~/lib/constants/sizing";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "~/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";

export interface ComboboxItem {
  value: string;
  label: string;
}

interface BaseComboboxProps {
  items: ComboboxItem[];
  displayLabel: string;
  placeholder?: string;
  buttonClassName?: string;
  popoverClassName?: string;
  onItemSelect: (value: string) => void;
  /** Keep the list open after a pick, for choosing several. */
  staysOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  triggerRef?: React.Ref<HTMLButtonElement>;
  isItemSelected: (value: string) => boolean;
  children: React.ReactNode;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  id?: string;
  /**
   * Set inside a dialog or drawer. The list renders outside it, where the
   * dialog's scroll lock would stop the wheel and touch from scrolling it.
   */
  modal?: boolean;
  /** Show the list as soon as the combobox mounts. */
  defaultOpen?: boolean;
  disabled?: boolean;
}

/** Browsers show a run of spaces as one, so people type one. */
const searchable = (text: string) => text.toLowerCase().replace(/\s+/g, " ");

/** The items with a word that starts with the search; labels that start with it come first. */
function matchingItems(items: ComboboxItem[], search: string): ComboboxItem[] {
  const query = searchable(search).trimStart();
  if (!query) return items;

  const startsLabel: ComboboxItem[] = [];
  const startsWord: ComboboxItem[] = [];
  for (const item of items) {
    const label = searchable(item.label);
    let at = label.indexOf(query);
    if (at === 0) {
      startsLabel.push(item);
      continue;
    }
    while (at > 0 && /[\p{L}\p{N}]/u.test(label.charAt(at - 1))) {
      at = label.indexOf(query, at + 1);
    }
    if (at > 0) startsWord.push(item);
  }
  return [...startsLabel, ...startsWord];
}

/**
 * Base combobox component that provides shared functionality for both single and multi-select comboboxes.
 * Handles popover state, command structure, filtering, and common UI elements.
 */
export function BaseCombobox({
  items,
  displayLabel,
  placeholder,
  buttonClassName,
  popoverClassName,
  onItemSelect,
  staysOpen = false,
  onOpenChange,
  triggerRef,
  isItemSelected,
  children,
  ariaLabel,
  ariaDescribedBy,
  id,
  modal = false,
  defaultOpen = false,
  disabled,
}: BaseComboboxProps) {
  const [open, setOpen] = React.useState(defaultOpen);

  const [search, setSearch] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const visibleItems = React.useMemo(
    () => matchingItems(items, search),
    [items, search],
  );

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) setSearch("");
    setOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  const handlePick = (value: string) => {
    onItemSelect(value);
    if (staysOpen) {
      // Typing the next search replaces this one.
      inputRef.current?.select();
    } else {
      handleOpenChange(false);
    }
  };

  const comboboxId = React.useId();
  const listboxId = `${comboboxId}-listbox`;

  return (
    <Popover open={open} onOpenChange={handleOpenChange} modal={modal}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={listboxId}
          aria-label={ariaLabel ?? `Select ${displayLabel}`}
          aria-describedby={ariaDescribedBy}
          id={id}
          disabled={disabled}
          className={cn(
            SEARCH_DROPDOWN_WIDTH,
            "justify-between",
            buttonClassName,
          )}
        >
          {children}
          <CaretSortIcon
            className="ml-2 h-4 w-4 shrink-0 opacity-50"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className={cn(SEARCH_POPOVER_WIDTH, "p-0", popoverClassName)}
        role="listbox"
        id={listboxId}
        aria-label={`${displayLabel} options`}
      >
        {/* cmdk's own filter reorders the DOM by score and doesn't restore it when the search is cleared. */}
        <Command shouldFilter={false}>
          <CommandInput
            ref={inputRef}
            value={search}
            onValueChange={setSearch}
            placeholder={placeholder ?? `Search ${displayLabel}`}
            className="h-9"
            aria-label={`Search ${displayLabel}`}
          />
          <CommandList>
            <CommandEmpty>No options found</CommandEmpty>
            <CommandGroup>
              {visibleItems.map((item) => (
                <CommandItem
                  key={item.value}
                  value={item.value}
                  onSelect={() => handlePick(item.value)}
                  // A click would take the focus, and the next search with it, out of the input.
                  onMouseDown={(event) => event.preventDefault()}
                  role="option"
                  aria-selected={isItemSelected(item.value)}
                >
                  {item.label}
                  <CheckIcon
                    className={cn(
                      "ml-auto h-4 w-4",
                      isItemSelected(item.value) ? "opacity-100" : "opacity-0",
                    )}
                    aria-hidden="true"
                  />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Hook for managing initial value reconciliation
 */
export function useComboboxInitialValues(
  initialValues: string | string[],
  items: ComboboxItem[],
) {
  const [values, setValues] = React.useState<string[]>(() => {
    // Initialize values during first render
    const valuesArray = Array.isArray(initialValues)
      ? initialValues
      : [initialValues];
    return reconcileInitialValues(valuesArray, items);
  });

  // Track previous values to avoid unnecessary updates
  const prevInitialValuesRef = React.useRef(initialValues);
  const prevItemsRef = React.useRef(items);

  React.useEffect(() => {
    // Only update if initialValues or items actually changed
    const initialValuesChanged = prevInitialValuesRef.current !== initialValues;

    // Deep comparison for items array to avoid infinite loops
    const itemsChanged =
      prevItemsRef.current.length !== items.length ||
      prevItemsRef.current.some((prevItem, index) => {
        const currentItem = items[index];
        return (
          !currentItem ||
          prevItem.value !== currentItem.value ||
          prevItem.label !== currentItem.label
        );
      });

    if (initialValuesChanged || itemsChanged) {
      const valuesArray = Array.isArray(initialValues)
        ? initialValues
        : [initialValues];
      const reconciledValues = reconcileInitialValues(valuesArray, items);
      setValues(reconciledValues);

      prevInitialValuesRef.current = initialValues;
      prevItemsRef.current = items;
    }
  }, [initialValues, items]);

  return { values, setValues };
}
