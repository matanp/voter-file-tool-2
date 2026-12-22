"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { Check, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { REPORT_TITLE_MAX_LENGTH } from "~/lib/validations/reports";

/**
 * Whether the key belongs to an input method editor (Chinese, Japanese or
 * Korean input) rather than to the form. Safari sends the Enter that ends a
 * composition after `isComposing` is false again, with keyCode 229.
 */
function isComposingKey({ nativeEvent }: KeyboardEvent): boolean {
  return nativeEvent.isComposing || nativeEvent.keyCode === 229;
}

/**
 * The row's title while it's being renamed. Only Save, Cancel, Enter and
 * Escape end it: a click elsewhere keeps the text.
 */
export function RenameField({
  fullTitle,
  value,
  takeFocus,
  onChange,
  onSave,
  onCancel,
}: {
  fullTitle: string;
  value: string;
  /** Whether the user just opened the input; false if it's only back on screen. */
  takeFocus: () => boolean;
  onChange: (value: string) => void;
  /** Gets the trimmed name, never a blank one. */
  onSave: (title: string) => void;
  onCancel: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const takeFocusOnMount = useRef(takeFocus);
  useEffect(() => {
    if (!takeFocusOnMount.current()) return;
    input.current?.focus();
    input.current?.select();
  }, []);

  const title = value.trim();
  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (title) onSave(title);
      }}
      // On the form, so Escape also works from Save and Cancel.
      onKeyDown={(event) => {
        if (isComposingKey(event)) {
          if (event.key === "Enter") event.preventDefault();
        } else if (event.key === "Escape") {
          onCancel();
        }
      }}
    >
      {/* Pulled left by its border and padding, so the text stays where the
          title was. 16px on phones, or iOS zooms in. */}
      <input
        ref={input}
        value={value}
        maxLength={REPORT_TITLE_MAX_LENGTH}
        placeholder={fullTitle}
        aria-label={`New name for ${fullTitle}`}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        className="-ml-[9px] h-7 min-w-0 flex-1 rounded border border-slate-400 bg-white px-2 text-base font-medium outline-none focus:ring-2 focus:ring-ring md:text-sm"
      />
      <Button
        type="submit"
        size="sm"
        className="h-8 w-9 px-2 text-xs md:h-7 md:w-auto"
        disabled={!title}
      >
        <Check className="h-3.5 w-3.5 shrink-0 md:mr-1" aria-hidden />
        <span className="max-md:sr-only">Save</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 w-9 px-2 text-xs md:h-7 md:w-auto"
        onClick={onCancel}
      >
        <X className="h-3.5 w-3.5 shrink-0 md:hidden" aria-hidden />
        <span className="max-md:sr-only">Cancel</span>
      </Button>
    </form>
  );
}
