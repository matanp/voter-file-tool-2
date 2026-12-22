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
  saved: boolean;
};

/**
 * Changes to reports that show at once, as a layer over the server's list.
 * A saved edit stays in the layer until the next list arrives; a failed one
 * comes out, which brings the old value back.
 */
export function useReportEdits(
  /**
   * Must ask for the list again, dropping any older request, so the next list
   * to arrive has the saved change. Also runs after a failure: a save that
   * timed out may have landed.
   */
  reload: () => void,
) {
  const [edits, setEdits] = useState<readonly Edit[]>([]);
  const nextKey = useRef(0);
  // One save at a time per report, so they reach the server in order.
  const queues = useRef(new Map<string, Promise<unknown>>());
  const { mutate } = useApiPatch<unknown, ReportChange>("/api/reports");

  /** Shows `change` and saves it. Rejects if the save fails. */
  const save = async (reportId: string, change: ReportChange) => {
    const key = nextKey.current++;
    setEdits((all) => [...all, { key, reportId, change, saved: false }]);
    const request = (queues.current.get(reportId) ?? Promise.resolve()).then(
      () => mutate(change, `/api/reports/${reportId}`),
    );
    queues.current.set(
      reportId,
      request.catch(() => undefined),
    );
    try {
      await request;
      setEdits((all) =>
        all.map((edit) => (edit.key === key ? { ...edit, saved: true } : edit)),
      );
    } catch (err) {
      setEdits((all) => all.filter((edit) => edit.key !== key));
      throw err;
    } finally {
      reload();
    }
  };

  /** Drops the saved edits: the list that just arrived includes them. */
  const listArrived = useCallback(() => {
    setEdits((all) => all.filter((edit) => !edit.saved));
  }, []);

  const apply = (report: HubReport): HubReport =>
    edits.reduce(
      (shown, edit) =>
        edit.reportId === report.id ? { ...shown, ...edit.change } : shown,
      report,
    );

  return { save, apply, listArrived };
}
