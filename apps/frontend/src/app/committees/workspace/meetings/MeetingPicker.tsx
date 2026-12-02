"use client";
/**
 * The one meeting picker for an Admin decision: the Pending accept (a meeting
 * is required) and an Appointed direct add (optional). Both offer the same
 * meetings (`useMeetingOptions`) and the same last choice, **New meeting…**,
 * which opens an inline create step under the picker (`NewMeetingStep`; no
 * nested dialog: it lives inside the action drawer). Creating posts the
 * record, adds it to the shared list and selects it.
 *
 * While the create step is open the picker shows **New meeting…** and stays
 * usable: choosing another option closes the step and takes that choice.
 * The caller's value is `""` meanwhile, so nothing half-made is submitted.
 *
 * The list loads when the picker first shows. Focus moves to the create
 * step's date field when it opens and back to the picker after Create or
 * Cancel.
 */
import React, { useEffect, useId, useRef, useState } from "react";

import { Label } from "~/components/ui/label";
import { NewMeetingStep } from "./NewMeetingStep";
import type { MeetingOption, MeetingOptions } from "./useMeetingOptions";

/** The `<option>` value that opens the create step. */
const NEW_MEETING = "__new_meeting__";

/**
 * A native select dressed like `~/components/ui/input` (border, height, green
 * focus ring), with room after the native arrow and a red invalid state.
 */
const SELECT_CLASS =
  "h-[var(--control-h)] w-full min-w-0 rounded-md border border-primary-200 bg-white pl-3 pr-2 text-sm ring-offset-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-red-600 aria-[invalid=true]:focus-visible:ring-red-600 dark:border-slate-800 dark:bg-slate-950";

/** The shape of a drawer form's `fieldProps(field)`, for the `<select>`. */
export type MeetingSelectProps = {
  id?: string;
  ref?: (el: HTMLElement | null) => void;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
};

export type MeetingPickerProps = {
  /** The shared list (`useMeetingOptions()`), owned by the caller. */
  meetings: MeetingOptions;
  /** The selected meeting's id; `""` for none. */
  value: string;
  onChange: (meetingId: string) => void;
  label: string;
  /** The empty choice's text, e.g. "No meeting" or "Choose a meeting…". */
  emptyLabel: string;
  /** Help text under the picker (it describes the `<select>`). */
  description?: React.ReactNode;
  disabled?: boolean;
  /** Told when the create step opens and closes (and on unmount). */
  onCreatingChange?: (creating: boolean) => void;
  /** Id, ref and error wiring for the `<select>` from the caller's form. */
  selectProps?: MeetingSelectProps;
  /** The caller's field error for the selection, shown under the picker. */
  error?: React.ReactNode;
};

export function MeetingPicker({
  meetings,
  value,
  onChange,
  label,
  emptyLabel,
  description,
  disabled = false,
  onCreatingChange,
  selectProps,
  error,
}: MeetingPickerProps) {
  const ids = useId();
  const selectId = selectProps?.id ?? `${ids}-meeting`;
  const descriptionId = `${ids}-description`;
  const selectRef = useRef<HTMLSelectElement | null>(null);
  const [creating, setCreatingState] = useState(false);
  /** The selection before the create step opened, restored on Cancel. */
  const previousValue = useRef("");
  const [focusPicker, setFocusPicker] = useState(false);

  const { load } = meetings;
  useEffect(() => load(), [load]);

  // Keep the caller's callback current without re-running the unmount cleanup.
  const onCreatingChangeRef = useRef(onCreatingChange);
  onCreatingChangeRef.current = onCreatingChange;
  useEffect(() => () => onCreatingChangeRef.current?.(false), []);

  useEffect(() => {
    if (!focusPicker) return;
    selectRef.current?.focus();
    setFocusPicker(false);
  }, [focusPicker]);

  const setCreating = (next: boolean) => {
    setCreatingState(next);
    onCreatingChangeRef.current?.(next);
  };

  const openCreate = () => {
    previousValue.current = value;
    onChange("");
    setCreating(true);
  };
  const cancelCreate = () => {
    setCreating(false);
    onChange(previousValue.current);
    setFocusPicker(true);
  };
  const created = (meeting: MeetingOption) => {
    setCreating(false);
    onChange(meeting.id);
    setFocusPicker(true);
  };

  const loading = meetings.status === "idle" || meetings.status === "loading";
  const describedBy =
    [description ? descriptionId : null, selectProps?.["aria-describedby"]]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div className="grid gap-2">
      <Label htmlFor={selectId}>{label}</Label>
      <select
        id={selectId}
        ref={(el) => {
          selectRef.current = el;
          selectProps?.ref?.(el);
        }}
        aria-invalid={selectProps?.["aria-invalid"]}
        aria-describedby={describedBy}
        value={creating ? NEW_MEETING : value}
        onChange={(e) => {
          const next = e.target.value;
          if (next === NEW_MEETING) {
            if (!creating) openCreate();
            return;
          }
          if (creating) setCreating(false);
          onChange(next);
        }}
        disabled={disabled || loading}
        className={SELECT_CLASS}
      >
        <option value="">{loading ? "Loading meetings…" : emptyLabel}</option>
        {meetings.meetings.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
        {!loading && <option value={NEW_MEETING}>New meeting…</option>}
      </select>
      {description && (
        <p id={descriptionId} className="text-sm text-slate-600 dark:text-slate-400">
          {description}
        </p>
      )}
      {error}
      {meetings.status === "error" && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {meetings.error}.{" "}
          <button type="button" className="underline" onClick={meetings.load}>
            Try again
          </button>
        </p>
      )}
      {creating && (
        <NewMeetingStep create={meetings.create} onCreated={created} onCancel={cancelCreate} />
      )}
    </div>
  );
}
