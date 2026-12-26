import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import type { RecentReport } from "~/lib/recentReports";

const seenSchema = z.object({
  /** Everything that finished by this ISO time has been seen. */
  before: z.string(),
  /** `runKey`s of later ones that have been seen. */
  keys: z.array(z.string()),
});
type Seen = z.infer<typeof seenSchema>;

const storageKey = (userId: string) => `report-status-seen:${userId}`;

/** One run of a report: a rerun keeps the id but not the time. */
export function runKey({ id, finishedAt }: RecentReport): string {
  return `${id} ${finishedAt}`;
}

/** The finish time in a `runKey`. */
function finishOf(key: string): string {
  return key.slice(key.indexOf(" ") + 1);
}

/** What this browser has stored for the user, or null if nothing usable. */
function read(userId: string): Seen | null {
  try {
    const parsed = seenSchema.safeParse(
      JSON.parse(localStorage.getItem(storageKey(userId)) ?? "null"),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The latest finish time among `recent`, or "" if none has finished. */
export function newestFinish(recent: readonly RecentReport[]): string {
  return recent.reduce((max, r) => {
    const at = r.finishedAt ?? "";
    return at > max ? at : max;
  }, "");
}

function includes(seen: Seen, report: RecentReport): boolean {
  return (
    report.finishedAt === null ||
    report.finishedAt <= seen.before ||
    seen.keys.includes(runKey(report))
  );
}

/**
 * Which finished reports the user has seen, kept in this browser. The first
 * time it's used in a browser, everything already finished counts as seen.
 * `recent` is null until the first answer.
 */
export function useSeenReports(
  userId: string,
  recent: readonly RecentReport[] | null,
) {
  const [seen, setSeen] = useState<Seen | null>(null);

  useEffect(() => {
    if (recent === null) return;
    const stored = read(userId);
    const first = { before: newestFinish(recent), keys: [] };
    // Without storage (blocked or full), what this page load has seen stands.
    setSeen((prev) => stored ?? prev ?? first);
    if (!stored) write(userId, first);
  }, [userId, recent]);

  // Another tab opened a report or visited the Reports page.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== storageKey(userId)) return;
      const stored = read(userId);
      if (stored) setSeen(stored);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId]);

  const markSeen = useCallback(
    (reports: readonly RecentReport[]) => {
      if (!recent || !seen) return;
      const current = read(userId) ?? seen;
      const added = reports.filter((r) => !includes(current, r)).map(runKey);
      if (added.length === 0) return;
      let next = { before: current.before, keys: [...current.keys, ...added] };
      // Once there's nothing new left, one time covers them all, so the keys
      // don't pile up. Another window may have seen later ones than this list
      // holds: those stay.
      if (recent.every((r) => includes(next, r))) {
        const newest = newestFinish(recent);
        const before = newest > next.before ? newest : next.before;
        next = {
          before,
          keys: next.keys.filter((key) => finishOf(key) > before),
        };
      }
      setSeen(next);
      write(userId, next);
    },
    [userId, recent, seen],
  );

  return {
    /** True until the first answer, so nothing flashes as new. */
    isSeen: (report: RecentReport) => seen === null || includes(seen, report),
    markSeen,
  };
}

function write(userId: string, seen: Seen): void {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(seen));
  } catch {
    // Storage can be blocked or full. The state still holds for this page.
  }
}
