"use client";

import * as React from "react";
import { CaretSortIcon, CheckIcon } from "@radix-ui/react-icons";

import { cn, reconcileInitialValues } from "~/lib/utils";
import { MIN_KEYBOARD_PX } from "~/hooks/useAboveKeyboard";
import { searchLabels } from "~/lib/labelSearch";
import { Button } from "~/components/ui/button";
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
import { CONTROL_CLASS } from "./controlStyles";
import { MatchedText } from "./MatchedText";
import { usePlaced } from "./usePlaced";

export interface ComboboxItem {
  value: string;
  label: string;
}

interface BaseComboboxProps {
  items: ComboboxItem[];
  displayLabel: string;
  placeholder?: string;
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

/** The search box's height with its bottom border, in px: `h-9` plus 1. */
const SEARCH_BOX_H = 37;
/** Room kept between the list and the edge of the visible window, in px. */
const EDGE = 12;
const MAX_LIST_H = 300;
const MIN_LIST_H = 80;
const KEYBOARD_SETTLE_MS = 300;
/** The list is as wide as its field, but no narrower than this, in px. Matches `min-w-56`. */
const MIN_LIST_W = 224;

interface Placement {
  side: "top" | "bottom";
  /** The edge of the field that a list wider than it lines up with. */
  align: "start" | "end";
  /** The list's height in px, without the search box. */
  listHeight: number;
}

/**
 * How much of the window an on-screen keyboard covers, in px, or 0. Pinch zoom
 * also shrinks the visual viewport; times the scale, only a keyboard does.
 */
function keyboardHeight(): number {
  const viewport = window.visualViewport;
  if (!viewport) return 0;
  const covered = window.innerHeight - viewport.height * viewport.scale;
  return covered < MIN_KEYBOARD_PX ? 0 : Math.round(covered);
}

/**
 * Where the list goes, chosen as it opens and again when a keyboard opens or
 * closes: below the field if it fits or
 * has more room there, otherwise above. It keeps that side and height while
 * the results change, so a list above the field doesn't jump below it.
 */
function placeList(trigger: HTMLElement, itemCount: number): Placement {
  const box = trigger.getBoundingClientRect();
  const viewport = window.visualViewport;
  const seen =
    viewport && keyboardHeight() > 0
      ? {
          top: viewport.offsetTop,
          bottom: viewport.offsetTop + viewport.height,
        }
      : { top: 0, bottom: window.innerHeight };
  const below = seen.bottom - box.bottom - EDGE - SEARCH_BOX_H;
  const above = box.top - seen.top - EDGE - SEARCH_BOX_H;
  // Rows are taller below md (`max-md:py-2.5`), and the group adds 8px.
  const row = window.innerWidth < 768 ? 40 : 32;
  const wanted = Math.min(MAX_LIST_H, Math.max(itemCount, 1) * row + 8);
  const side = below >= wanted || below >= above ? "bottom" : "top";
  return {
    side,
    align:
      box.left + MIN_LIST_W > window.innerWidth - EDGE && box.right > MIN_LIST_W
        ? "end"
        : "start",
    listHeight: Math.max(
      MIN_LIST_H,
      Math.min(wanted, side === "bottom" ? below : above),
    ),
  };
}

function setRef<T>(ref: React.Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") ref(value);
  else if (ref) (ref as React.MutableRefObject<T | null>).current = value;
}

/**
 * Base combobox component that provides shared functionality for both single and multi-select comboboxes.
 * Handles popover state, command structure, filtering, and common UI elements.
 */
export function BaseCombobox({
  items,
  displayLabel,
  placeholder,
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
  const [placement, setPlacement] = React.useState<Placement>({
    side: "bottom",
    align: "start",
    listHeight: MAX_LIST_H,
  });

  const [search, setSearch] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const buttonRef = React.useRef<HTMLButtonElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  // The list and the search box wait for this.
  const placed = usePlaced(open, contentRef, buttonRef);
  const matches = React.useMemo(
    () => searchLabels(items, search, (item) => item.label),
    [items, search],
  );

  const hasItems = items.length > 0;
  React.useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    setPlacement(placeList(buttonRef.current, items.length));
    // Only on opening, or when the items first load into an open list: the
    // list holds its place while the results change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hasItems]);

  const itemCount = React.useRef(items.length);
  itemCount.current = items.length;
  React.useEffect(() => {
    const viewport = window.visualViewport;
    if (!open || !viewport) return;
    let keyboard = keyboardHeight();
    let settled: number | undefined;
    const place = () => {
      const button = buttonRef.current;
      if (!button) return;
      // The list hangs from its field, so a field under the keyboard has to come up first.
      if (
        keyboard > 0 &&
        button.getBoundingClientRect().bottom >
          viewport.offsetTop + viewport.height
      )
        button.scrollIntoView({ block: "center" });
      setPlacement(placeList(button, itemCount.current));
    };
    const onResize = () => {
      const now = keyboardHeight();
      if (now === keyboard) return;
      keyboard = now;
      place();
      // The browser may scroll the search box into view once the keyboard is up.
      window.clearTimeout(settled);
      settled = window.setTimeout(place, KEYBOARD_SETTLE_MS);
    };
    viewport.addEventListener("resize", onResize);
    return () => {
      window.clearTimeout(settled);
      viewport.removeEventListener("resize", onResize);
    };
  }, [open]);

  React.useEffect(() => {
    if (placed) inputRef.current?.focus({ preventScroll: true });
  }, [placed]);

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
          ref={(el) => {
            buttonRef.current = el;
            setRef(triggerRef, el);
          }}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={listboxId}
          aria-label={ariaLabel ?? `Select ${displayLabel}`}
          aria-describedby={ariaDescribedBy}
          id={id}
          disabled={disabled}
          className={cn(CONTROL_CLASS, "justify-between")}
        >
          {children}
          <CaretSortIcon
            className="ml-2 h-4 w-4 shrink-0 opacity-50"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        side={placement.side}
        align={placement.align}
        // The list keeps the side it opened on, where `placeList` makes it fit.
        // This also turns off Radix's sideways shift, which `placement.align`
        // stands in for.
        avoidCollisions={false}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          // Back to the field, without panning a pinch-zoomed page to it, and
          // only if the focus didn't go somewhere else.
          event.preventDefault();
          if (document.activeElement === document.body)
            buttonRef.current?.focus({ preventScroll: true });
        }}
        className="w-[var(--radix-popover-trigger-width)] min-w-56 p-0"
        role="listbox"
        id={listboxId}
        aria-label={`${displayLabel} options`}
      >
        {/* While it closes, the list stays drawn for the fade. */}
        {!placed && open ? (
          // Holds the list's size, so Radix places the popover where the list will be.
          <div style={{ height: placement.listHeight + SEARCH_BOX_H }} />
        ) : (
          // cmdk's own filter reorders the DOM by score and doesn't restore it when the search is cleared.
          <Command shouldFilter={false}>
            <CommandInput
              ref={inputRef}
              value={search}
              onValueChange={setSearch}
              placeholder={placeholder ?? `Search ${displayLabel}`}
              className="h-9 text-base md:text-sm"
              aria-label={`Search ${displayLabel}`}
            />
            <CommandList
              className="max-h-none"
              style={{ height: placement.listHeight }}
            >
              <CommandEmpty>No options found</CommandEmpty>
              <CommandGroup>
                {matches.map(({ item, ranges }) => (
                  <CommandItem
                    key={item.value}
                    value={item.value}
                    onSelect={() => handlePick(item.value)}
                    // A click would take the focus, and the next search with it, out of the input.
                    onMouseDown={(event) => event.preventDefault()}
                    role="option"
                    aria-selected={isItemSelected(item.value)}
                    className="max-md:py-2.5"
                  >
                    <span className="min-w-0 break-words">
                      <MatchedText text={item.label} ranges={ranges} />
                    </span>
                    <CheckIcon
                      className={cn(
                        "ml-auto h-4 w-4 shrink-0",
                        isItemSelected(item.value)
                          ? "opacity-100"
                          : "opacity-0",
                      )}
                      aria-hidden="true"
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        )}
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
