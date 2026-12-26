"use client";
/**
 * Loads the selected committee from `GET /api/committee/{id}/detail`.
 *
 * Stale requests (plan §6): when the selection changes, the previous request
 * is aborted, and every result is tagged with the committee id and generation
 * it was requested for. A result is shown only while it still matches the
 * current selection, so a slow response for an earlier committee can never
 * replace a later one, even if the abort loses a race with the response.
 *
 * `reload` refetches the same committee. A successful detail stays on screen
 * (with `refreshing: true`) until the new one arrives; a failed one turns back
 * into `loading`.
 *
 * A `seed` (the first committee's detail, streamed with the page) stands in for
 * the first request. It is dropped once the selection moves or `reload` runs,
 * so coming back to that committee fetches it afresh.
 */
import { useCallback, useEffect, useState } from "react";

import {
  committeeDetailResponseSchema,
  type CommitteeDetailResponse,
} from "~/lib/validations/committee";
import type { SeededDetail } from "./workspaceSeed";

export type CommitteeDetailState =
  /** No committee selected. */
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; detail: CommitteeDetailResponse; refreshing: boolean }
  | {
      status: "error";
      error: string;
      /** The endpoint answered 403 or 404: no such committee in the term, or not the caller's to see. */
      unavailable: boolean;
    };

/** The seeded response while the hook is `loading` from it, else null. */
export type PendingSeed = SeededDetail["response"] | null;

export type CommitteeDetailData = CommitteeDetailState & {
  /** Refetches the current committee (retry, or after a mutation). */
  reload: () => void;
  /** For `StreamedDetail`, so the server can render the detail into the page. */
  pendingSeed: PendingSeed;
};

type Result = {
  committeeId: number;
  generation: number;
} & (
  | { ok: true; detail: CommitteeDetailResponse }
  | { ok: false; error: string; unavailable: boolean }
);

export function committeeDetailUrl(committeeId: number): string {
  return `/api/committee/${committeeId}/detail`;
}

class CommitteeUnavailableError extends Error {}

export async function fetchCommitteeDetail(
  committeeId: number,
  signal: AbortSignal,
): Promise<CommitteeDetailResponse> {
  const response = await fetch(committeeDetailUrl(committeeId), {
    method: "GET",
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) {
    let message = `Failed to load committee (status ${response.status})`;
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === "string") message = body.error;
    } catch {
      // keep the status message
    }
    throw response.status === 403 || response.status === 404
      ? new CommitteeUnavailableError(message)
      : new Error(message);
  }
  return committeeDetailResponseSchema.parse(await response.json());
}

export function useCommitteeDetail(
  committeeId: number | null,
  initialSeed: SeededDetail | null = null,
): CommitteeDetailData {
  const [seed, setSeed] = useState(initialSeed);
  const [generation, setGeneration] = useState(0);
  const [result, setResult] = useState<Result | null>(null);

  const activeSeed =
    seed !== null && generation === 0 && seed.committeeListId === committeeId
      ? seed
      : null;
  useEffect(() => {
    if (seed !== null && activeSeed === null) setSeed(null);
  }, [seed, activeSeed]);

  useEffect(() => {
    if (committeeId === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    const tag = { committeeId, generation };

    const request = activeSeed
      ? activeSeed.response.then(
          (detail) => detail ?? fetchCommitteeDetail(committeeId, signal),
        )
      : fetchCommitteeDetail(committeeId, signal);
    request.then(
      (detail) => {
        if (!signal.aborted) setResult({ ...tag, ok: true, detail });
      },
      (err: unknown) => {
        if (signal.aborted) return;
        setResult({
          ...tag,
          ok: false,
          error: err instanceof Error ? err.message : "Failed to load committee",
          unavailable: err instanceof CommitteeUnavailableError,
        });
      },
    );
    return () => controller.abort();
  }, [committeeId, generation, activeSeed]);

  const reload = useCallback(() => setGeneration((g) => g + 1), []);

  const state = deriveState(committeeId, generation, result);
  return {
    ...state,
    reload,
    pendingSeed:
      state.status === "loading" ? (activeSeed?.response ?? null) : null,
  };
}

function deriveState(
  committeeId: number | null,
  generation: number,
  result: Result | null,
): CommitteeDetailState {
  if (committeeId === null) return { status: "idle" };
  if (!result || result.committeeId !== committeeId) return { status: "loading" };
  const current = result.generation === generation;
  if (result.ok) {
    return { status: "ready", detail: result.detail, refreshing: !current };
  }
  return current
    ? { status: "error", error: result.error, unavailable: result.unavailable }
    : { status: "loading" };
}
