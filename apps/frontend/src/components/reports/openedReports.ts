import { createExternalStore, useExternalStore } from "~/lib/externalStore";

/**
 * Ids of the reports opened since the app loaded. Outside React because Back
 * can mount /reports again with old data, in which an opened report is still
 * generating, and because the top bar and the page both open reports.
 */
const openedReports = createExternalStore<ReadonlySet<string>>(new Set());

export function markReportOpened(id: string): void {
  openedReports.set(new Set([...openedReports.get(), id]));
}

export function useOpenedReports(): ReadonlySet<string> {
  return useExternalStore(openedReports);
}

/** For tests, which share the module. */
export function resetOpenedReports(): void {
  openedReports.set(new Set());
}
