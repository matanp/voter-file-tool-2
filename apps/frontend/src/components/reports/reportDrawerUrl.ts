import {
  SCOPE_REPORT_TYPES,
  type ScopeReportType,
} from "@voter-file-tool/shared-validators";

/** `/reports?new=<type>` opens the Generate report drawer on that type. */
export const NEW_REPORT_PARAM = "new";

/** The report type in a `?new=` value, or null if it isn't one. */
export function parseNewReportParam(
  value: string | null | undefined,
): ScopeReportType | null {
  return SCOPE_REPORT_TYPES.find((type) => type === value) ?? null;
}

/**
 * The /reports link that opens the drawer on `type`. Keeps the other params
 * of `current` (e.g. `qa_agent`), so an old URL's survive its redirect.
 */
export function reportDrawerHref(
  type: ScopeReportType,
  current: Record<string, string | string[] | undefined> = {},
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(current)) {
    for (const v of [value].flat()) {
      if (v !== undefined) params.append(key, v);
    }
  }
  params.set(NEW_REPORT_PARAM, type);
  return `/reports?${params.toString()}`;
}
