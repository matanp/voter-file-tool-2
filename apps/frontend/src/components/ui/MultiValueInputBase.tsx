"use client";

import * as React from "react";
import { Input } from "~/components/ui/input";
import { Badge } from "~/components/ui/badge";
import { ChipRemoveButton } from "~/components/ui/ChipRemoveButton";
import { cn } from "~/lib/utils";
import {
  SEARCH_INPUT_MIN_WIDTH,
  SEARCH_BADGE_MAX_WIDTH,
} from "~/lib/constants/sizing";
import { ADDS_CHIP_ON_BLUR_ATTR } from "~/lib/pendingChip";

interface MultiValueInputBaseProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "value" | "onChange" | "placeholder"
  > {
  placeholder: string;
  value?: string | string[];
  onChange: (value: string[]) => void;
  className?: string;
  inputClassName?: string;
  badgeContainerClassName?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: () => void;
  onInputChange?: (value: string) => void; // Callback for input value changes
  children?: React.ReactNode; // For suggestion overlays
  /** Maps typed text to the value added on blur, e.g. to a known value's own spelling. */
  resolveOnBlur?: (typed: string) => string;
}

export interface MultiValueInputBaseRef {
  addValue: (value?: string) => void;
  getInputValue: () => string;
  focus: () => void;
}

/**
 * Base component for multi-value text inputs with shared state management,
 * tokenization, and badge rendering logic.
 */
export const MultiValueInputBase = React.forwardRef<
  MultiValueInputBaseRef,
  MultiValueInputBaseProps
>(
  (
    {
      placeholder,
      value,
      onChange,
      className,
      inputClassName,
      badgeContainerClassName,
      onKeyDown,
      onBlur,
      onInputChange,
      children,
      resolveOnBlur,
      ...inputProps
    },
    ref,
  ) => {
    const inputRef = React.useRef<HTMLInputElement>(null);
    const [inputValue, setInputValue] = React.useState("");
    const [values, setValues] = React.useState<string[]>(() => {
      // Initialize values from props during initial render
      if (Array.isArray(value)) {
        return value;
      } else if (typeof value === "string" && value.trim() !== "") {
        return [value];
      } else {
        return [];
      }
    });

    // Track previous value to avoid unnecessary updates
    const prevValueRef = React.useRef(value);
    const isInitialRender = React.useRef(true);
    const onChangeRef = React.useRef(onChange);
    const isPropUpdateRef = React.useRef(false);

    // Keep onChange ref up to date
    React.useEffect(() => {
      onChangeRef.current = onChange;
    }, [onChange]);

    // Update values when props change, but avoid unnecessary updates
    React.useEffect(() => {
      // Only update if the value prop actually changed
      if (prevValueRef.current !== value) {
        const newValues = Array.isArray(value)
          ? value
          : typeof value === "string" && value.trim() !== ""
            ? [value]
            : [];

        // Mark this as a prop-driven update to prevent duplicate onChange calls
        isPropUpdateRef.current = true;
        setValues(newValues);
        prevValueRef.current = value;
      }
    }, [value]);

    // Call onChange when values change (but not during initial render or prop updates)
    React.useEffect(() => {
      if (!isInitialRender.current && !isPropUpdateRef.current) {
        onChangeRef.current(values);
      }
      // Reset the prop update flag after checking it
      isPropUpdateRef.current = false;
      isInitialRender.current = false;
    }, [values]);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      onKeyDown?.(e);

      // Ctrl/Cmd+Enter is the search shortcut: it blurs the input, which adds the text, then searches.
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) return;

      // Only handle Enter/Comma if the event wasn't already handled by parent
      if (!e.defaultPrevented && (e.key === "Enter" || e.key === ",")) {
        e.preventDefault();
        addValue();
      }
    };

    const handleBlur = (e: React.FocusEvent<HTMLDivElement>) => {
      // Moving to a suggestion in the overlay is still choosing a value.
      if (e.currentTarget.contains(e.relatedTarget)) return;
      addValue(resolveOnBlur?.(inputValue.trim()));
      onBlur?.();
    };

    const addValue = (valueToAdd?: string) => {
      const trimmedValue = (valueToAdd ?? inputValue).trim();
      if (trimmedValue) {
        setValues((prevValues) => {
          if (!prevValues.includes(trimmedValue)) {
            return [...prevValues, trimmedValue];
          }
          return prevValues;
        });
      }
      setInputValue("");
    };

    // Expose functions via ref
    React.useImperativeHandle(ref, () => ({
      addValue,
      getInputValue: () => inputValue,
      focus: () => inputRef.current?.focus(),
    }));

    const removeValue = (valueToRemove: string) => {
      const newValues = values.filter((v) => v !== valueToRemove);
      setValues(newValues);
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const newValue = e.target.value;
      setInputValue(newValue);
      onInputChange?.(newValue);
    };

    return (
      <div className={cn("flex flex-col gap-2", className)}>
        <div className="relative" onBlur={handleBlur}>
          <Input
            ref={inputRef}
            type="text"
            placeholder={placeholder}
            value={inputValue}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            className={cn(SEARCH_INPUT_MIN_WIDTH, inputClassName)}
            {...{ [ADDS_CHIP_ON_BLUR_ATTR]: "" }}
            {...inputProps}
          />
          {children}
        </div>

        {/* Display selected values as badges */}
        {values.length > 0 && (
          <div
            className={cn(
              "flex flex-wrap gap-1",
              SEARCH_BADGE_MAX_WIDTH,
              badgeContainerClassName,
            )}
          >
            {values.map((value) => (
              <Badge
                key={value}
                variant="secondary"
                className="text-xs px-2 py-1"
              >
                {value}
                <ChipRemoveButton
                  label={value}
                  onRemove={() => removeValue(value)}
                />
              </Badge>
            ))}
          </div>
        )}
      </div>
    );
  },
);

MultiValueInputBase.displayName = "MultiValueInputBase";
