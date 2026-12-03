import type { QuickName } from "~/lib/quickNameSearch";

/**
 * Voters (`/recordsearch`) deep link: `?firstName=Jane&lastName=Doe` opens the
 * simple name search with those names and runs it. Used by the home page's
 * "Find a voter" form.
 */
export const RECORD_SEARCH_FIRST_NAME_PARAM = "firstName";
export const RECORD_SEARCH_LAST_NAME_PARAM = "lastName";

type ReadableParams = Pick<URLSearchParams, "get">;

/** The names in the URL, or null when neither is given (blank counts as absent). */
export function quickNameFromUrl(params: ReadableParams | null): QuickName | null {
  const firstName = params?.get(RECORD_SEARCH_FIRST_NAME_PARAM)?.trim() ?? "";
  const lastName = params?.get(RECORD_SEARCH_LAST_NAME_PARAM)?.trim() ?? "";
  if (firstName === "" && lastName === "") return null;
  return { firstName, lastName };
}
