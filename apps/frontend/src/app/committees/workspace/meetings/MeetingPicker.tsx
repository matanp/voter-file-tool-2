"use client";
/**
 * The one meeting picker for an Admin decision: the Pending accept (a meeting
 * is required) and an Appointed direct add (optional). Both offer the same
 * meetings (`useMeetingOptions`) and the same last choice, **New meeting…**,
 * which opens an inline create step under the picker (no nested dialog: it
 * lives inside the action drawer). Creating posts the record, adds it to the
 * shared list and selects it.
 *
 * The list loads when the picker first shows. Focus moves to the create
 * step's date field when it opens and back to the picker when it closes.
 */
import React, { useEffect, useId, useRef, useState } from "react";
import type { MeetingType } from "@prisma/client";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { RadioGroup, RadioOption } from "~/components/ui/radio-group";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import type {
  MeetingOption,
  MeetingOptions,
  NewMeetingField,
} from "./useMeetingOptions";

/** The `<option>` value that opens the create step. */
const NEW_MEETING = "__new_meeting__";
const NOTES_MAX = 2000;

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
  const [previousValue, setPreviousValue] = useState("");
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
    setPreviousValue(value);
    onChange("");
    setCreating(true);
  };
  const cancelCreate = () => {
    setCreating(false);
    onChange(previousValue);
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
        value={value}
        onChange={(e) => {
          if (e.target.value === NEW_MEETING) openCreate();
          else onChange(e.target.value);
        }}
        disabled={disabled || loading || creating}
        className="h-[var(--control-h)] w-full min-w-0 rounded-md border border-slate-200 bg-white px-2 text-sm ring-offset-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-950 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-red-600 dark:border-slate-800 dark:bg-slate-950 dark:ring-offset-slate-950 dark:focus-visible:ring-slate-300"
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
          <button type="button" className="underline" onClick={meetings.retry}>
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

type FocusableField = "meetingDate" | "notes";
type StepErrors = Partial<Record<NewMeetingField, string>> & { form?: string };

const TYPE_CHOICES = [
  ["EXECUTIVE_COMMITTEE", "Executive committee"],
  ["OTHER", "Other"],
] as const satisfies ReadonlyArray<readonly [MeetingType, string]>;

/** The inline create step: date (required), type, optional notes. */
function NewMeetingStep({
  create,
  onCreated,
  onCancel,
}: {
  create: MeetingOptions["create"];
  onCreated: (meeting: MeetingOption) => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const [meetingDate, setMeetingDate] = useState("");
  const [meetingType, setMeetingType] = useState<MeetingType>("EXECUTIVE_COMMITTEE");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<StepErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const dateRef = useRef<HTMLInputElement | null>(null);
  const notesRef = useRef<HTMLTextAreaElement | null>(null);
  // Focus after the render that re-enables the fields; opening focuses the date.
  const [focusField, setFocusField] = useState<FocusableField | null>("meetingDate");

  useEffect(() => {
    if (!focusField) return;
    (focusField === "meetingDate" ? dateRef : notesRef).current?.focus();
    setFocusField(null);
  }, [focusField]);

  const clearError = (field: FocusableField) =>
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });

  const submit = async () => {
    if (submitting) return;
    if (!meetingDate) {
      setErrors({ meetingDate: "Enter the meeting date." });
      setFocusField("meetingDate");
      return;
    }
    setErrors({});
    setSubmitting(true);
    const result = await create({ meetingDate, meetingType, notes });
    if (result.ok) {
      onCreated(result.meeting);
      return;
    }
    setSubmitting(false);
    const { fieldErrors } = result;
    if (fieldErrors.meetingDate ?? fieldErrors.notes) {
      setErrors(fieldErrors);
      setFocusField(fieldErrors.meetingDate ? "meetingDate" : "notes");
    } else {
      setErrors({ form: `Could not create the meeting: ${result.message}` });
    }
  };
  const submitOnEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void submit();
    }
  };

  const fieldWiring = (field: FocusableField) => ({
    id: `${ids}-${field}`,
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": errors[field] ? `${ids}-${field}-error` : undefined,
  });
  const fieldError = (field: FocusableField) =>
    errors[field] ? (
      <p id={`${ids}-${field}-error`} className="text-sm text-red-700 dark:text-red-400">
        {errors[field]}
      </p>
    ) : null;

  return (
    <div
      role="group"
      aria-labelledby={`${ids}-title`}
      aria-busy={submitting || undefined}
      className="grid gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900"
    >
      <p id={`${ids}-title`} className="text-sm font-medium">
        New meeting
      </p>
      <div className="grid gap-2">
        <Label htmlFor={`${ids}-meetingDate`}>Meeting date</Label>
        <Input
          {...fieldWiring("meetingDate")}
          ref={dateRef}
          type="date"
          required
          aria-required
          value={meetingDate}
          disabled={submitting}
          onChange={(e) => {
            setMeetingDate(e.target.value);
            clearError("meetingDate");
          }}
          onKeyDown={submitOnEnter}
          className={cn(
            "dark:border-slate-800 dark:bg-slate-950",
            errors.meetingDate && "border-red-600",
          )}
        />
        {fieldError("meetingDate")}
      </div>
      <div className="grid gap-2">
        <Label id={`${ids}-type`}>Meeting type</Label>
        <RadioGroup
          aria-labelledby={`${ids}-type`}
          value={meetingType}
          onValueChange={(v) => setMeetingType(v as MeetingType)}
          disabled={submitting}
          className="flex flex-wrap gap-x-6 gap-y-2"
        >
          {TYPE_CHOICES.map(([value, text]) => (
            <RadioOption key={value} id={`${ids}-type-${value}`} value={value} label={text} />
          ))}
        </RadioGroup>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${ids}-notes`}>Notes (optional)</Label>
        <Textarea
          {...fieldWiring("notes")}
          ref={notesRef}
          rows={2}
          maxLength={NOTES_MAX}
          value={notes}
          disabled={submitting}
          onChange={(e) => {
            setNotes(e.target.value);
            clearError("notes");
          }}
          className="min-h-[60px]"
        />
        {fieldError("notes")}
      </div>
      {errors.form && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {errors.form}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={submitting}
          aria-busy={submitting || undefined}
          onClick={() => void submit()}
        >
          {submitting ? "Creating…" : "Create meeting"}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={submitting} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
