"use client";
/**
 * The meeting records an Admin can tie a decision to: accepting a pending
 * submission (required by `handleRequest`) and, optionally, an Appointed
 * direct add (`POST /api/committee/add`).
 *
 * The list is loaded from `GET /api/admin/meetings` (Admin-only, newest
 * first) only when a picker first shows it (`load`). `create` posts a new
 * record to `POST /api/admin/meetings` and adds it to this list, so every
 * picker sharing the hook's result offers it at once.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import type { MeetingType } from "@prisma/client";
import {
  fieldErrorsSchema,
  firstFieldMessages,
} from "@voter-file-tool/shared-validators";

import { formatCalendarDateForDisplay } from "~/lib/dateUtils";

/** The newest meetings offered; older ones are a bulk-review job for Meetings. */
export const MEETING_OPTIONS_LIMIT = 20;

export const MEETINGS_URL = `/api/admin/meetings?limit=${MEETING_OPTIONS_LIMIT}`;
export const CREATE_MEETING_URL = "/api/admin/meetings";

const meetingSchema = z.object({
  id: z.string(),
  meetingDate: z.string(),
  meetingType: z.string(),
});
type MeetingRecordSummary = z.infer<typeof meetingSchema>;

const meetingsResponseSchema = z.object({ meetings: z.array(meetingSchema) });
const createdResponseSchema = z.object({ meeting: meetingSchema });

export type MeetingOption = { id: string; label: string; meetingDate: string };

export type MeetingListStatus = "idle" | "loading" | "ready" | "error";

/** What `POST /api/admin/meetings` takes. */
export type NewMeetingInput = {
  /** `YYYY-MM-DD`. */
  meetingDate: string;
  meetingType: MeetingType;
  notes?: string;
};

export type NewMeetingField = keyof NewMeetingInput;

export type CreateMeetingResult =
  | { ok: true; meeting: MeetingOption }
  | {
      ok: false;
      message: string;
      /** A 422's per-field messages (first one per field). */
      fieldErrors: Partial<Record<NewMeetingField, string>>;
    };

export type MeetingOptions = {
  status: MeetingListStatus;
  /** Why the list failed to load (`status === "error"`). */
  error: string | null;
  /** Loaded and created meetings, newest meeting date first. */
  meetings: MeetingOption[];
  /** Starts the load if it has not started. */
  load: () => void;
  /** Loads again after a failure. */
  retry: () => void;
  /** Creates a meeting record and adds it to `meetings`. */
  create: (input: NewMeetingInput) => Promise<CreateMeetingResult>;
};

const MEETING_TYPE_LABELS: Record<string, string> = {
  EXECUTIVE_COMMITTEE: "Executive committee",
  OTHER: "Other meeting",
};

export function meetingLabel(meeting: {
  meetingDate: string;
  meetingType: string;
}): string {
  const type = MEETING_TYPE_LABELS[meeting.meetingType] ?? meeting.meetingType;
  return `${formatCalendarDateForDisplay(meeting.meetingDate)} · ${type}`;
}

function toOption(meeting: MeetingRecordSummary): MeetingOption {
  return { id: meeting.id, label: meetingLabel(meeting), meetingDate: meeting.meetingDate };
}

function dateValue(option: MeetingOption): number {
  const time = new Date(option.meetingDate).getTime();
  return Number.isNaN(time) ? 0 : time;
}

/** Created meetings first among equals, then newest meeting date first. */
function mergeOptions(created: MeetingOption[], loaded: MeetingOption[]): MeetingOption[] {
  const seen = new Set<string>();
  const all = [...created, ...loaded].filter((m) => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
  // Array.prototype.sort is stable, so equal dates keep created-first order.
  return all.sort((a, b) => dateValue(b) - dateValue(a));
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

async function postMeeting(input: NewMeetingInput): Promise<CreateMeetingResult> {
  const notes = input.notes?.trim();
  let response: Response;
  try {
    response = await fetch(CREATE_MEETING_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        meetingDate: input.meetingDate,
        meetingType: input.meetingType,
        ...(notes ? { notes } : {}),
      }),
    });
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Request failed",
      fieldErrors: {},
    };
  }
  const body = await readJson(response);
  if (response.ok) {
    const parsed = createdResponseSchema.safeParse(body);
    if (parsed.success) return { ok: true, meeting: toOption(parsed.data.meeting) };
    return { ok: false, message: "The server sent an unexpected reply", fieldErrors: {} };
  }
  const failure = (body ?? {}) as { error?: unknown; fieldErrors?: unknown };
  const parsedFieldErrors = fieldErrorsSchema.safeParse(failure.fieldErrors);
  const fieldErrors: Partial<Record<NewMeetingField, string>> = {};
  if (parsedFieldErrors.success) {
    const first = firstFieldMessages(parsedFieldErrors.data);
    for (const field of ["meetingDate", "meetingType", "notes"] as const) {
      if (first[field]) fieldErrors[field] = first[field];
    }
  }
  return {
    ok: false,
    message:
      typeof failure.error === "string" && failure.error
        ? failure.error
        : `Request failed with status ${response.status}`,
    fieldErrors,
  };
}

export function useMeetingOptions(): MeetingOptions {
  const [status, setStatus] = useState<MeetingListStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<MeetingOption[]>([]);
  const [created, setCreated] = useState<MeetingOption[]>([]);
  const [generation, setGeneration] = useState(0);
  // Read by the stable `load`/`retry`, so pickers can call them from a mount effect.
  const statusRef = useRef<MeetingListStatus>("idle");

  useEffect(() => {
    if (generation === 0) return;
    const controller = new AbortController();
    statusRef.current = "loading";
    setStatus("loading");
    setError(null);
    void (async () => {
      try {
        const response = await fetch(MEETINGS_URL, {
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Could not load meetings (status ${response.status})`);
        }
        const { meetings } = meetingsResponseSchema.parse(await response.json());
        if (controller.signal.aborted) return;
        setLoaded(meetings.map(toOption));
        statusRef.current = "ready";
        setStatus("ready");
      } catch (err) {
        if (controller.signal.aborted) return;
        statusRef.current = "error";
        setStatus("error");
        setError(err instanceof Error ? err.message : "Could not load meetings");
      }
    })();
    return () => controller.abort();
  }, [generation]);

  const load = useCallback(() => {
    if (statusRef.current !== "idle") return;
    statusRef.current = "loading";
    setGeneration((g) => g + 1);
  }, []);

  const retry = useCallback(() => {
    if (statusRef.current !== "error") return;
    statusRef.current = "loading";
    setGeneration((g) => g + 1);
  }, []);

  const create = useCallback(async (input: NewMeetingInput) => {
    const result = await postMeeting(input);
    if (result.ok) setCreated((prev) => [result.meeting, ...prev]);
    return result;
  }, []);

  const meetings = useMemo(() => mergeOptions(created, loaded), [created, loaded]);

  return useMemo(
    () => ({ status, error, meetings, load, retry, create }),
    [status, error, meetings, load, retry, create],
  );
}
