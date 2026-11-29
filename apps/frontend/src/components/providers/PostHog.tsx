"use client";
import { useSession } from "next-auth/react";
import posthog from "posthog-js";
import { PostHogProvider } from "posthog-js/react";
import { useEffect, useRef } from "react";

// Agent-driven QA opens the app with `?qa_agent=1`. Tagging the tab lets the
// PostHog project's test-account filter drop those events. The tag is
// session-scoped (sessionStorage), so it sticks to the agent's tab across
// navigations without leaking into the human's other tabs in the same profile.
export const QA_AGENT_PARAM = "qa_agent";
// `?qa_run=<id>` tags the tab with the simulated user-testing run it belongs
// to, so a run's events can be queried by `properties.qa_run` even when
// several persona agents share one Chrome profile. It's a URL param, so only
// short ids of letters, digits, `_` and `-` are kept.
export const QA_RUN_PARAM = "qa_run";
const QA_RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;

// Attributes that hold readable text, which can name a voter (e.g. a chip's
// "Remove MAIN ST" label). Replays mask these like text; layout attributes
// (class, style, href, data-*) stay so the replay still renders.
const READABLE_ATTRIBUTES = new Set([
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "alt",
  "content",
  "label",
  "placeholder",
  "title",
  "value",
]);

export function maskReadableAttribute(name: string, value: string): string {
  return READABLE_ATTRIBUTES.has(name) ? "*".repeat(value.length) : value;
}

if (typeof window !== "undefined") {
  posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY ?? "", {
    api_host: "/ingest",
    ui_host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    // Anonymous visitors (bots, sign-in page bounces) still send events but
    // don't get person profiles, so they don't inflate user counts.
    person_profiles: "identified_only",
    // Pin the defaults date so SDK upgrades don't silently change behaviour.
    // 2026-05-30 also stops rage clicks firing on text selection
    // (triple-click to select a field's value).
    defaults: "2026-05-30",
    // Count a pageview on path and query changes, as the old hand-rolled
    // PostHogPageView did, so pageview counts stay comparable.
    capture_pageview: { path: true, search: true },
    capture_pageleave: true,
    // Uncaught errors and unhandled rejections → PostHog Error Tracking.
    capture_exceptions: true,
    // Voter data (names, addresses, DOBs, phones) is on screen almost
    // everywhere, so nothing on-screen leaves the browser: replays mask all
    // text and inputs, and autocapture drops element text and attributes
    // (aria-labels and titles can name voters too). Narrowing this to
    // voter-data areas is .scratch/posthog-analytics/issues/13.
    mask_all_text: true,
    mask_all_element_attributes: true,
    // Replays would otherwise include console output whenever the project
    // setting allows it, and a console.error can print a voter record. This
    // client-side false overrides the project setting.
    enable_recording_console_log: false,
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: "*",
      maskAttributeFn: maskReadableAttribute,
    },
    // `loaded` runs before the automatic initial pageview, so that pageview
    // is tagged too.
    loaded: (ph) => {
      const params = new URLSearchParams(window.location.search);
      const tags: Record<string, true | string> = {};
      if (params.has(QA_AGENT_PARAM)) tags[QA_AGENT_PARAM] = true;
      const run = params.get(QA_RUN_PARAM);
      if (run !== null && QA_RUN_ID.test(run)) tags[QA_RUN_PARAM] = run;
      if (Object.keys(tags).length > 0) ph.register_for_session(tags);
    },
  });
}
export function CSPostHogProvider({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession();
  // NextAuth hands back a new session object on every refetch (e.g. when a
  // background tab regains focus). Re-identifying each time sends a `$set`,
  // which starts a fresh PostHog session in idle tabs and inflates session
  // counts. Only identify when the identity or its properties change.
  const lastIdentified = useRef<string | null>(null);

  useEffect(() => {
    if (status === "unauthenticated") {
      // So the next sign-in identifies, even as the same user.
      lastIdentified.current = null;
      // The session ended without signOutEverywhere, e.g. it expired between
      // visits. Reset so later anonymous events don't attach to the person
      // who left. Ask PostHog rather than a ref: its identified state
      // persists across reloads, and after signOutEverywhere it is already
      // anonymous, so this doesn't reset twice.
      if (posthog.get_property("$user_state") === "identified") {
        posthog.reset();
      }
      return;
    }
    if (status !== "authenticated" || !session.user?.id) return;

    const isDev = process.env.NODE_ENV === "development";
    const properties = {
      name: isDev ? `DEV - ${session.user.name}` : session.user.name,
      email: isDev ? `DEV - ${session.user.email}` : session.user.email,
      privilegeLevel: session.privilegeLevel,
      devMode: isDev,
    };
    const key = JSON.stringify([session.user.id, properties]);
    if (lastIdentified.current === key) return;
    lastIdentified.current = key;

    // Every event carries the Privilege, so insights can break down by it
    // without a person join. reset() clears it on sign-out.
    posthog.register({ privilege_level: session.privilegeLevel });
    posthog.identify(session.user.id, properties);
  }, [session, status]);

  return <PostHogProvider client={posthog}>{children}</PostHogProvider>;
}
