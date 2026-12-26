/** Marks multi-value inputs whose typed text becomes a chip when they lose focus. */
export const ADDS_CHIP_ON_BLUR_ATTR = "data-adds-chip-on-blur";

/** Marks an input while its text still has to be read, or refused, when it loses focus: a two-digit year, or half a date. */
export const READ_ON_BLUR_ATTR = "data-read-on-blur";

/**
 * The focused multi-value input, if it holds typed text that losing focus would turn into a chip.
 * A form can blur it before submitting, so the typed text is part of the search.
 */
export function focusedInputWithPendingChip(): HTMLInputElement | null {
  const el = typeof document === "undefined" ? null : document.activeElement;
  return el instanceof HTMLInputElement &&
    el.hasAttribute(ADDS_CHIP_ON_BLUR_ATTR) &&
    el.value.trim() !== ""
    ? el
    : null;
}

/**
 * The focused input whose typed text only reaches the form when it loses focus,
 * as a chip or as a date. Blur it before submitting or closing its editor.
 */
export function focusedInputWithPendingText(): HTMLInputElement | null {
  const el = typeof document === "undefined" ? null : document.activeElement;
  return el instanceof HTMLInputElement && el.hasAttribute(READ_ON_BLUR_ATTR)
    ? el
    : focusedInputWithPendingChip();
}

/**
 * For `onMouseDown` on controls near such an input: keeps focus in it, so its chip isn't added
 * mid-click, which could move the control out from under the pointer or arrive after the click
 * was handled. The click handler blurs the input instead. Inside the filter editor a date read on
 * blur is left alone: it moves nothing, and has to be read before a checkbox there replaces its field.
 */
export function keepPendingChipFocus(event: React.MouseEvent) {
  if (isOnButton(event) && focusedInputWithPendingChip()) {
    event.preventDefault();
  }
}

/**
 * The same for the search form's own buttons, whose click handlers wait for a date too. A tap blurs
 * and clicks at once, before the date has reached the rows.
 */
export function keepPendingTextFocus(event: React.MouseEvent) {
  if (isOnButton(event) && focusedInputWithPendingText()) {
    event.preventDefault();
  }
}

const isOnButton = (event: React.MouseEvent) =>
  event.target instanceof Element && event.target.closest("button") !== null;
