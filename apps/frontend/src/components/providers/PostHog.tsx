"use client";
import { useSession } from "next-auth/react";
import posthog from "posthog-js";
import { PostHogProvider } from "posthog-js/react";
import { useEffect, useRef } from "react";
import { addQaTags, resolveQaTags, tabSessionStorage } from "~/lib/qaTags";
import { scrubInviteTokens } from "~/lib/scrubTelemetry";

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
  return READABLE_ATTRIBUTES.has(name)
    ? "*".repeat(value.length)
    : scrubInviteTokens(value);
}

/**
 * PostHog runs only when a project key is set. A local or offline copy
 * leaves it empty, so nothing is sent and the hosts aren't needed. Read at
 * call time so tests can toggle it; Next inlines the value at build.
 */
export function posthogEnabled(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY);
}

/** This machine's hosts, `ust.localhost` included. No deployed site uses one. */
export function isLocalHost(hostname: string): boolean {
  return /^(localhost|.+\.localhost|127\.0\.0\.1|\[::1\])$/.test(hostname);
}

const posthogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
if (typeof window !== "undefined" && posthogKey) {
  const tagQaEvent = addQaTags(
    resolveQaTags(window.location.search, tabSessionStorage()),
  );
  posthog.init(posthogKey, {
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
    // The app uses no feature flags or surveys. Each flags request would send
    // the visitor's first URL, invite token included, and `before_send` doesn't
    // run on it.
    advanced_disable_feature_flags: true,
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
    // PostHog Logs can capture the console too, with the page URL. The project
    // setting alone turns that on and a client-side false doesn't stop it, so
    // drop every record.
    logs: { beforeSend: () => null },
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: "*",
      maskAttributeFn: maskReadableAttribute,
      // Applies to the replay's own page URLs as well as recorded requests.
      // Snapshots are compressed before `before_send`, so it can't reach them.
      maskCapturedNetworkRequestFn: scrubInviteTokens,
      // Setting that function turns off PostHog's own redaction of request
      // bodies and headers, so keep both out whatever the project settings say.
      recordBody: false,
      recordHeaders: false,
    },
    // Runs on every event, including the initial pageview, autocapture,
    // rage clicks, exceptions and pageleave.
    before_send: (event) => scrubInviteTokens(tagQaEvent(event)),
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
    if (!posthogEnabled()) return;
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

    // The host too: a production build can run locally (serve.sh --prod).
    const isDev =
      process.env.NODE_ENV === "development" ||
      isLocalHost(window.location.hostname);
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
