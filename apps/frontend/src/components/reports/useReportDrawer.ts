import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type {
  ScopedReportData,
  ScopeReportType,
} from "@voter-file-tool/shared-validators";
import type { ReportScopeDefault } from "./ScopedReportForm";
import { NEW_REPORT_PARAM, parseNewReportParam } from "./reportDrawerUrl";

/** One opening of the Generate report drawer. */
export type ReportDrawerRequest = {
  type: ScopeReportType;
  scope: ReportScopeDefault | null;
  /** Fills in the form with an earlier report's options. Wins over `scope`. */
  options: ScopedReportData | null;
  /** Where focus goes when the drawer closes. */
  returnFocusTo: HTMLElement | null;
};

export type ReportDrawerState = {
  /** The open drawer, or null when closed. */
  request: ReportDrawerRequest | null;
  open: (
    type: ScopeReportType,
    options?: Partial<Omit<ReportDrawerRequest, "type">>,
  ) => void;
  close: () => void;
};

/** Open/closed state for a `GenerateReportDrawer`. */
export function useReportDrawer(): ReportDrawerState {
  const [request, setRequest] = useState<ReportDrawerRequest | null>(null);
  const open = useCallback<ReportDrawerState["open"]>(
    (type, options) =>
      setRequest({
        type,
        scope: null,
        options: null,
        returnFocusTo: null,
        ...options,
      }),
    [],
  );
  const close = useCallback(() => setRequest(null), []);
  return { request, open, close };
}

/**
 * `useReportDrawer` that `?new=<type>` in the URL also opens. The param stays
 * while the drawer is open, so a reload or Forward opens it again, and goes
 * when the drawer closes. Opening from a button leaves the URL alone.
 */
export function useReportDrawerWithUrl(): ReportDrawerState {
  const drawer = useReportDrawer();
  const { open, close } = drawer;
  const type = parseNewReportParam(useSearchParams()?.get(NEW_REPORT_PARAM));
  const openedFromUrl = useRef(false);
  useEffect(() => {
    if (type) {
      openedFromUrl.current = true;
      open(type);
    } else if (openedFromUrl.current) {
      // Back, or a link to the plain page, while the drawer was open.
      openedFromUrl.current = false;
      close();
    }
  }, [type, open, close]);

  const closeAndClearUrl = useCallback(() => {
    close();
    const url = new URL(window.location.href);
    if (!url.searchParams.has(NEW_REPORT_PARAM)) return;
    openedFromUrl.current = false;
    url.searchParams.delete(NEW_REPORT_PARAM);
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, [close]);
  return { ...drawer, close: closeAndClearUrl };
}
