// Not the package root, which would add zod to every page that prints a date.
import { DEFAULT_APP_TIME_ZONE } from "@voter-file-tool/shared-validators/appTimeZone";
import { isTimeZone } from "./isTimeZone";

/**
 * The IANA zone `raw` names, or `DEFAULT_APP_TIME_ZONE` when it's unset
 * or empty (`env.js` treats the two alike).
 * Throws on a name `Intl` doesn't know, so a typo fails loudly.
 */
export function resolveAppTimeZone(raw: string | undefined): string {
  if (raw === undefined || raw === "") return DEFAULT_APP_TIME_ZONE;
  if (!isTimeZone(raw)) {
    throw new Error(
      `NEXT_PUBLIC_APP_TIME_ZONE is not an IANA time zone: "${raw}"`,
    );
  }
  return raw;
}

/**
 * **App Time Zone**: the zone an Instant's calendar day and time of day are
 * read in. It belongs to the county party, not the viewer, so everyone sees
 * the same day, and a server in UTC renders what the browser hydrates.
 * `NEXT_PUBLIC_` so the server and the browser read the same value.
 */
export const APP_TIME_ZONE = resolveAppTimeZone(
  process.env.NEXT_PUBLIC_APP_TIME_ZONE,
);
