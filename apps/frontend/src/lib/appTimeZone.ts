/** The county party's zone when `NEXT_PUBLIC_APP_TIME_ZONE` is unset. */
export const DEFAULT_APP_TIME_ZONE = "America/New_York";

/**
 * The IANA zone `raw` names, or `DEFAULT_APP_TIME_ZONE` when it's empty.
 * Throws on a name `Intl` doesn't know, so a typo fails loudly.
 */
export function resolveAppTimeZone(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  const zone = trimmed === "" ? DEFAULT_APP_TIME_ZONE : trimmed;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    throw new Error(
      `NEXT_PUBLIC_APP_TIME_ZONE is not an IANA time zone: "${zone}"`,
    );
  }
  return zone;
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
