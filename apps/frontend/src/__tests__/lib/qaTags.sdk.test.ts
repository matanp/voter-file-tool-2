/**
 * The QA tags against the real posthog-js SDK: they must survive what wipes
 * PostHog's own session properties (reset on sign-out, session adoption).
 */
import type { CaptureResult } from "posthog-js";
import type * as PostHogModule from "posthog-js";
import { addQaTags, resolveQaTags } from "~/lib/qaTags";

const TOKEN = "phc_test";
type Seen = { event: string; qa_agent?: unknown; qa_run?: unknown };

function initRealPostHog(search: string) {
  const { PostHog: PostHogClass } =
    jest.requireActual<typeof PostHogModule>("posthog-js");
  const seen: Seen[] = [];
  const tag = addQaTags(resolveQaTags(search, window.sessionStorage));
  // init with a name returns a new, initialised instance.
  const ph = new PostHogClass().init(
    TOKEN,
    {
      api_host: "http://127.0.0.1:9",
      defaults: "2026-05-30",
      person_profiles: "identified_only",
      capture_pageview: false,
      capture_pageleave: false,
      autocapture: false,
      disable_session_recording: true,
      advanced_disable_flags: true,
      disable_surveys: true,
      before_send: (event: CaptureResult | null) => {
        const tagged = tag(event);
        // Only this test's events; the SDK sends its own ($set, …) too.
        if (tagged && !tagged.event.startsWith("$")) {
          seen.push({
            event: tagged.event,
            qa_agent: tagged.properties.qa_agent,
            qa_run: tagged.properties.qa_run,
          });
        }
        return null; // never send
      },
    },
    `qa-test-${Math.random()}`,
  );
  if (!ph) throw new Error("posthog-js did not initialise");
  return { ph, seen };
}

const TAGS = { qa_agent: true, qa_run: "run-a" };

describe("QA tags with the real posthog-js", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it("still tags events after reset() (sign-out mid-run)", () => {
    const { ph, seen } = initRealPostHog("?qa_agent=1&qa_run=run-a");
    ph.capture("before");
    ph.reset();
    ph.capture("after");
    expect(seen).toEqual([
      { event: "before", ...TAGS },
      { event: "after", ...TAGS },
    ]);
  });

  it("still tags events after the tab adopts another tab's session", () => {
    const { ph, seen } = initRealPostHog("?qa_agent=1&qa_run=run-a");
    ph.capture("before");
    // Another tab in the profile starts a new session in shared storage.
    const key = `ph_${TOKEN}_posthog`;
    const stored = JSON.parse(window.localStorage.getItem(key) ?? "{}") as {
      $sesid?: unknown;
    };
    stored.$sesid = [Date.now(), "sibling-session", Date.now() - 1000];
    window.localStorage.setItem(key, JSON.stringify(stored));
    ph.persistence?.load();
    ph.capture("after");
    expect(seen).toEqual([
      { event: "before", ...TAGS },
      { event: "after", ...TAGS },
    ]);
  });
});
