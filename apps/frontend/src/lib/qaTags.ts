import type { CaptureResult } from "posthog-js";

// Agent-driven QA opens the app with `?qa_agent=1`. Tagging the tab lets the
// PostHog project's test-account filter drop those events.
export const QA_AGENT_PARAM = "qa_agent";
// `?qa_run=<id>` tags the tab with the simulated user-testing run it belongs
// to, so a run's events can be queried by `properties.qa_run` even when
// several persona agents share one Chrome profile. A run is always agent
// traffic, so it implies `qa_agent`. Only short ids of letters, digits, `_`
// and `-` become the property. The raw query string still reaches PostHog in
// `$current_url`, so this keeps the property clean; it isn't a privacy filter.
export const QA_RUN_PARAM = "qa_run";
const QA_RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;
// The tags live in this tab's sessionStorage, not in PostHog's session
// properties: posthog-js drops those on `reset()` (sign-out), when its session
// rotates, and when the tab adopts another tab's session, which would quietly
// untag the rest of a run. sessionStorage sticks to the tab across navigations
// and reloads without leaking into the human's other tabs in the same profile.
export const QA_TAGS_STORAGE_KEY = "vft_qa_tags";

export type QaTags = { qa_agent?: true; qa_run?: string };

function runTag(value: unknown): Pick<QaTags, "qa_run"> {
  return typeof value === "string" && QA_RUN_ID.test(value)
    ? { qa_run: value }
    : {};
}

/** Rebuild saved tags from known fields only, so a bad value can't break events. */
function parseSaved(saved: string | null): QaTags {
  if (!saved) return {};
  const value: unknown = JSON.parse(saved);
  if (typeof value !== "object" || value === null) return {};
  const { qa_agent, qa_run } = value as Record<string, unknown>;
  return qa_agent === true ? { qa_agent: true, ...runTag(qa_run) } : {};
}

/**
 * Tags from the page URL, saved for the tab; or, with none, the tab's saved
 * tags. Read on page load, so a client-side navigation doesn't change them.
 * Any `qa_run` param, valid or not, starts a new tagging: an invalid id tags
 * the tab as agent traffic with no run, rather than keeping an older run's id.
 */
export function resolveQaTags(search: string, storage: Storage | null): QaTags {
  const params = new URLSearchParams(search);
  const run = params.get(QA_RUN_PARAM);
  const tags: QaTags = {};
  if (params.has(QA_AGENT_PARAM) || run !== null) tags.qa_agent = true;
  Object.assign(tags, runTag(run));
  if (run !== null && !tags.qa_run) {
    console.warn(
      `Ignoring ?${QA_RUN_PARAM}: use 1-64 letters, digits, "_" or "-".`,
    );
  }
  if (!storage) return tags;
  try {
    if (tags.qa_agent) {
      storage.setItem(QA_TAGS_STORAGE_KEY, JSON.stringify(tags));
      return tags;
    }
    return parseSaved(storage.getItem(QA_TAGS_STORAGE_KEY));
  } catch {
    // Storage blocked or a corrupt value: tag only from this URL.
    return tags;
  }
}

// Reading `window.sessionStorage` throws where storage is blocked.
export function tabSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** `before_send` hook: stamp the tab's QA tags onto every event. */
export function addQaTags(tags: QaTags) {
  return (event: CaptureResult | null): CaptureResult | null => {
    if (event && tags?.qa_agent) {
      event.properties = { ...event.properties, ...tags };
    }
    return event;
  };
}
