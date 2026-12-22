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
import { useCallback, useEffect, useMemo, useReducer } from "react";
import { z } from "zod";
import { MeetingType } from "@prisma/client";

import { formatCalendarDateForDisplay } from "~/lib/dateUtils";
import { createMeetingSchema, type CreateMeetingData } from "~/lib/validations/committee";
import { errorMessage, firstFieldErrors, readJson } from "../apiJson";

/** The newest meetings offered; older ones are a bulk-review job for Meetings. */
export const MEETING_OPTIONS_LIMIT = 20;

export const MEETINGS_URL = `/api/admin/meetings?limit=${MEETING_OPTIONS_LIMIT}`;
export const CREATE_MEETING_URL = "/api/admin/meetings";

/** How a meeting type reads in a picker option and in the create step. */
export const MEETING_TYPE_LABELS: Record<MeetingType, string> = {
  [MeetingType.EXECUTIVE_COMMITTEE]: "Executive committee",
  [MeetingType.OTHER]: "Other meeting",
};

const meetingSchema = z.object({
  id: z.string(),
  meetingDate: z.string(),
  meetingType: z.nativeEnum(MeetingType),
});
type MeetingRecordSummary = z.infer<typeof meetingSchema>;

const meetingsResponseSchema = z.object({ meetings: z.array(meetingSchema) });
const createdResponseSchema = z.object({ meeting: meetingSchema });

export type MeetingOption = { id: string; label: string; meetingDate: string };

export type MeetingListStatus = "idle" | "loading" | "ready" | "error";

/** A field of `POST /api/admin/meetings`. */
export type NewMeetingField = keyof CreateMeetingData;
const NEW_MEETING_FIELDS: readonly NewMeetingField[] = createMeetingSchema.keyof().options;

/** What the create step sends. */
export type NewMeetingInput = {
  /** `YYYY-MM-DD`. */
  meetingDate: string;
  meetingType: MeetingType;
  notes?: string;
};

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
  /** Starts the load if it has not started, or again after a failure. */
  load: () => void;
  /** Creates a meeting record and adds it to `meetings`. */
  create: (input: NewMeetingInput) => Promise<CreateMeetingResult>;
};

export function meetingLabel(meeting: {
  meetingDate: string;
  meetingType: MeetingType;
}): string {
  return `${formatCalendarDateForDisplay(meeting.meetingDate)} · ${MEETING_TYPE_LABELS[meeting.meetingType]}`;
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
  const serverFieldErrors = firstFieldErrors(body);
  const fieldErrors: Partial<Record<NewMeetingField, string>> = {};
  for (const field of NEW_MEETING_FIELDS) {
    const message = serverFieldErrors[field];
    if (message) fieldErrors[field] = message;
  }
  return {
    ok: false,
    message: errorMessage(body, `Request failed with status ${response.status}`),
    fieldErrors,
  };
}

type ListState = {
  status: MeetingListStatus;
  error: string | null;
  loaded: MeetingOption[];
  created: MeetingOption[];
  /** Bumped to start a fetch; 0 until the first `load`. */
  generation: number;
};

type ListAction =
  | { type: "load" }
  | { type: "loaded"; meetings: MeetingOption[] }
  | { type: "failed"; error: string }
  | { type: "created"; meeting: MeetingOption };

function listReducer(state: ListState, action: ListAction): ListState {
  switch (action.type) {
    case "load":
      // Only from idle or after a failure; a load in flight or done stays put.
      if (state.status !== "idle" && state.status !== "error") return state;
      return { ...state, status: "loading", error: null, generation: state.generation + 1 };
    case "loaded":
      return { ...state, status: "ready", loaded: action.meetings };
    case "failed":
      return { ...state, status: "error", error: action.error };
    case "created":
      return { ...state, created: [action.meeting, ...state.created] };
  }
}

const INITIAL_STATE: ListState = {
  status: "idle",
  error: null,
  loaded: [],
  created: [],
  generation: 0,
};

export function useMeetingOptions(): MeetingOptions {
  const [state, dispatch] = useReducer(listReducer, INITIAL_STATE);
  const { status, error, loaded, created, generation } = state;

  useEffect(() => {
    if (generation === 0) return;
    const controller = new AbortController();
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
        dispatch({ type: "loaded", meetings: meetings.map(toOption) });
      } catch (err) {
        if (controller.signal.aborted) return;
        dispatch({
          type: "failed",
          error: err instanceof Error ? err.message : "Could not load meetings",
        });
      }
    })();
    return () => controller.abort();
  }, [generation]);

  // `dispatch` never changes, so pickers can call `load` from a mount effect.
  const load = useCallback(() => dispatch({ type: "load" }), []);

  const create = useCallback(async (input: NewMeetingInput) => {
    const result = await postMeeting(input);
    if (result.ok) dispatch({ type: "created", meeting: result.meeting });
    return result;
  }, []);

  const meetings = useMemo(() => mergeOptions(created, loaded), [created, loaded]);

  return useMemo(
    () => ({ status, error, meetings, load, create }),
    [status, error, meetings, load, create],
  );
}
