import { useCallback, useEffect, useRef, useState } from "react";
import {
  addUnstartedReport,
  startFailure,
  startFailureMessage,
  type UnstartedReport,
} from "./unstartedReports";

/**
 * Why the report on a full-page form failed, for the form to show. When its
 * request fails after the user has left the page, the top bar's list shows it.
 */
export function usePageReportFailure({
  type,
  href,
}: Pick<UnstartedReport, "type" | "href">) {
  const [failure, setFailure] = useState<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const onStartError = useCallback(
    (error: Error) => {
      const message = startFailureMessage(error);
      if (mounted.current) setFailure(message);
      else {
        addUnstartedReport({
          type,
          href,
          message,
          failure: startFailure(error),
        });
      }
    },
    [type, href],
  );
  return { failure, setFailure, onStartError };
}
