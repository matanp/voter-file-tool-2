"use client";
/**
 * `MeetingPicker`'s inline create step: date (required), type and optional
 * notes. It focuses the date field when it opens; after a failed create it
 * focuses the first invalid field, or shows the server's error as an alert.
 */
import React, { useEffect, useRef, useState } from "react";
import { MeetingType } from "@prisma/client";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { RadioGroup, RadioOption } from "~/components/ui/radio-group";
import { Textarea } from "~/components/ui/textarea";
import { MEETING_NOTES_MAX } from "~/lib/validations/committee";
import { useFieldErrors } from "../drawer/drawerParts";
import {
  MEETING_TYPE_LABELS,
  type MeetingOption,
  type MeetingOptions,
} from "./useMeetingOptions";

/** The step's controls that can carry an error, in the order they appear. */
type StepField = "meetingDate" | "notes";
const STEP_FIELDS: readonly StepField[] = ["meetingDate", "notes"];

const MEETING_TYPES = Object.values(MeetingType);

export function NewMeetingStep({
  create,
  onCreated,
  onCancel,
}: {
  create: MeetingOptions["create"];
  onCreated: (meeting: MeetingOption) => void;
  onCancel: () => void;
}) {
  const fieldErrors = useFieldErrors(STEP_FIELDS);
  const { fieldProps, fieldError, inputId } = fieldErrors;
  const [meetingDate, setMeetingDate] = useState("");
  const [meetingType, setMeetingType] = useState<MeetingType>(MeetingType.EXECUTIVE_COMMITTEE);
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const dateRef = useRef<HTMLInputElement | null>(null);
  const titleId = `${inputId("meetingDate")}-step-title`;
  const typeLabelId = `${inputId("meetingDate")}-type-label`;

  useEffect(() => dateRef.current?.focus(), []);

  const submit = async () => {
    if (submitting) return;
    setFormError(null);
    if (fieldErrors.show(meetingDate ? {} : { meetingDate: "Enter the meeting date." })) return;
    setSubmitting(true);
    const result = await create({ meetingDate, meetingType, notes });
    if (result.ok) {
      onCreated(result.meeting);
      return;
    }
    setSubmitting(false);
    // `show` focuses once the fields are enabled again.
    const { meetingDate: dateError, notes: notesError } = result.fieldErrors;
    if (!fieldErrors.show({ meetingDate: dateError, notes: notesError })) {
      setFormError(`Could not create the meeting: ${result.message}`);
    }
  };
  const submitOnEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void submit();
    }
  };

  const dateProps = fieldProps("meetingDate");

  return (
    <div
      role="group"
      aria-labelledby={titleId}
      aria-busy={submitting || undefined}
      className="grid gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900"
    >
      <h4 id={titleId} className="text-sm font-semibold">
        New meeting
      </h4>
      <div className="grid gap-2">
        <Label htmlFor={dateProps.id}>Meeting date</Label>
        <Input
          {...dateProps}
          ref={(el) => {
            dateRef.current = el;
            dateProps.ref(el);
          }}
          type="date"
          required
          value={meetingDate}
          disabled={submitting}
          onChange={(e) => {
            setMeetingDate(e.target.value);
            fieldErrors.clear(["meetingDate"]);
          }}
          onKeyDown={submitOnEnter}
          className="aria-[invalid=true]:border-red-600 aria-[invalid=true]:focus-visible:ring-red-600 dark:border-slate-800 dark:bg-slate-950"
        />
        {fieldError("meetingDate")}
      </div>
      <div className="grid gap-2">
        <Label id={typeLabelId}>Meeting type</Label>
        <RadioGroup
          aria-labelledby={typeLabelId}
          value={meetingType}
          onValueChange={(v) => setMeetingType(v as MeetingType)}
          disabled={submitting}
          className="flex flex-wrap gap-x-6 gap-y-2"
        >
          {MEETING_TYPES.map((value) => (
            <RadioOption
              key={value}
              id={`${typeLabelId}-${value}`}
              value={value}
              label={MEETING_TYPE_LABELS[value]}
            />
          ))}
        </RadioGroup>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={inputId("notes")}>Notes (optional)</Label>
        <Textarea
          {...fieldProps("notes")}
          rows={2}
          maxLength={MEETING_NOTES_MAX}
          value={notes}
          disabled={submitting}
          onChange={(e) => {
            setNotes(e.target.value);
            fieldErrors.clear(["notes"]);
          }}
          className="min-h-[60px]"
        />
        {fieldError("notes")}
      </div>
      {formError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {formError}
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
