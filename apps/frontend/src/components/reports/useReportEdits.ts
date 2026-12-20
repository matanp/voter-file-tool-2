import { useCallback, useRef, useState } from "react";
import { useApiPatch } from "~/hooks/useApiMutation";
import type { HubReport } from "~/lib/reportsHub";

/** What the list can change about a report without a form. */
export type ReportChange = Partial<Pick<HubReport, "public">> & {
  title?: string;
};

type Edit = {
  key: number;
  reportId: string;
  change: ReportChange;
  /** The newest list request when the save landed; null until then. */
  savedDuring: number | null;
};

/**
 * Changes to reports that show at once, as a layer over the server's list.
 * An edit stays in the layer until a list asked for after its save arrives,
 * so a reload that started earlier can't flash the old value; a failed save
 * takes its edit out, which brings the old value back.
 */
export function useReportEdits(
  /** The number of the newest list request. */
  latestRequest: () => number,
) {
  const [edits, setEdits] = useState<readonly Edit[]>([]);
  const nextKey = useRef(0);
  // One save at a time per report, so they reach the server in order.
  const queues = useRef(new Map<string, Promise<unknown>>());
  const { mutate } = useApiPatch<unknown, ReportChange>("/api/reports");

  /** Shows `change` and saves it. Rejects if the save fails. */
  const save = async (reportId: string, change: ReportChange) => {
    const key = nextKey.current++;
    setEdits((all) => [...all, { key, reportId, change, savedDuring: null }]);
    const request = (queues.current.get(reportId) ?? Promise.resolve()).then(
      () => mutate(change, `/api/reports/${reportId}`),
    );
    queues.current.set(
      reportId,
      request.catch(() => undefined),
    );
    try {
      await request;
      const savedDuring = latestRequest();
      setEdits((all) =>
        all.map((edit) => (edit.key === key ? { ...edit, savedDuring } : edit)),
      );
    } catch (err) {
      setEdits((all) => all.filter((edit) => edit.key !== key));
      throw err;
    }
  };

  /** Drops the edits that the list from request number `request` includes. */
  const listArrived = useCallback((request: number) => {
    setEdits((all) =>
      all.filter(
        (edit) => edit.savedDuring === null || edit.savedDuring >= request,
      ),
    );
  }, []);

  const apply = (report: HubReport): HubReport =>
    edits.reduce(
      (shown, edit) =>
        edit.reportId === report.id ? { ...shown, ...edit.change } : shown,
      report,
    );

  return { save, apply, listArrived };
}
