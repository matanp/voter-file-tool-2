import { useCallback, useEffect, useRef, useState } from "react";
import type { ScopedReportFormData } from "~/lib/loadScopedReportFormData";

export type ReportFormDataState =
  | { status: "loading" }
  | { status: "ready"; data: ScopedReportFormData }
  /** Signed out, or below Leader. */
  | { status: "denied" }
  | { status: "error" };

/**
 * The scoped report form's choices (GET /api/reports/formOptions), loaded the
 * first time `wanted` is true and kept while mounted. An error is tried again
 * on the next opening, or with `reload`.
 */
export function useReportFormData(wanted: boolean): {
  state: ReportFormDataState;
  reload: () => void;
} {
  const [state, setState] = useState<ReportFormDataState>({
    status: "loading",
  });
  const inFlight = useRef(false);
  const loaded = useRef(false);

  const load = useCallback(() => {
    if (inFlight.current || loaded.current) return;
    inFlight.current = true;
    setState({ status: "loading" });
    void fetch("/api/reports/formOptions")
      .then(async (response): Promise<ReportFormDataState> => {
        if (response.status === 401 || response.status === 403) {
          return { status: "denied" };
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as ScopedReportFormData;
        loaded.current = true;
        return { status: "ready", data };
      })
      .catch((err): ReportFormDataState => {
        console.error("Error loading the report form:", err);
        return { status: "error" };
      })
      .then((next) => {
        inFlight.current = false;
        setState(next);
      });
  }, []);

  useEffect(() => {
    if (wanted) load();
  }, [wanted, load]);

  return { state, reload: load };
}
