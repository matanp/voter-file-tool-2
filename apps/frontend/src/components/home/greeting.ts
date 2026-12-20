import { APP_TIME_ZONE } from "~/lib/appTimeZone";

/** "Good morning" / "Good afternoon" / "Good evening" for `now` in the county. */
export function timeOfDayGreeting(now: Date = new Date()): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone: APP_TIME_ZONE,
    }).format(now),
  );
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** "Good evening, Jane", or no name when the account has none. */
export function homeGreeting(
  name: string | null | undefined,
  now?: Date,
): string {
  const first = name?.trim().split(/\s+/)[0];
  const greeting = timeOfDayGreeting(now);
  return first ? `${greeting}, ${first}` : greeting;
}
