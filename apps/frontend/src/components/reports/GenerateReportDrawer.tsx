"use client";
/**
 * The Generate report drawer, opened from /reports and the committees
 * workspace: the shared `ActionDrawer` around `ScopedReportForm`, for any of
 * the scoped report types. Open it with `useReportDrawer`.
 *
 * Once the server accepts a job the drawer closes, and the top bar
 * (`ReportStatusMenu`) follows the job.
 */
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import {
  ActionDrawer,
  ActionDrawerAlert,
  ActionDrawerBody,
  ActionDrawerFooter,
} from "~/components/ui/action-drawer";
import { Button } from "~/components/ui/button";
import { LoadingRegion } from "~/components/ui/page-skeleton";
import { SCOPE_REPORT_REGISTRY } from "@voter-file-tool/shared-validators";
import { Skeleton } from "~/components/ui/skeleton";
import { useReportFormData } from "~/hooks/useReportFormData";
import { hasPrivilegeFor } from "~/lib/utils";
import { reportDrawerHref } from "./reportDrawerUrl";
import { ScopedReportForm } from "./ScopedReportForm";
import { SCOPE_REPORT_UI } from "./scopeReportUiRegistry";
import { addUnstartedReport, type StartFailure } from "./unstartedReports";
import type { ReportDrawerRequest } from "./useReportDrawer";

export interface GenerateReportDrawerProps {
  /** The open drawer, or null when closed. */
  request: ReportDrawerRequest | null;
  onClose: () => void;
  /**
   * A job started. `drawerWasOpen` is false if the user closed the drawer
   * while the request was in flight.
   */
  onQueued?: (reportId: string, drawerWasOpen: boolean) => void;
  /**
   * Where focus goes after a report starts, and whenever `returnFocusTo` is
   * missing or gone. Without it, focus goes to `returnFocusTo`.
   */
  fallbackFocus?: () => HTMLElement | null;
}

export function GenerateReportDrawer({
  request,
  onClose,
  onQueued,
  fallbackFocus,
}: GenerateReportDrawerProps) {
  // Keep showing the last request while the sheet slides shut. `generation`
  // remounts the form, so nothing carries over between openings.
  const [shown, setShown] = useState<{
    request: ReportDrawerRequest;
    generation: number;
  } | null>(null);
  if (request && request !== shown?.request) {
    setShown({ request, generation: (shown?.generation ?? 0) + 1 });
  }
  const current = request ?? shown?.request ?? null;

  const formData = useReportFormData(request !== null);

  // What's open now, read when a request comes back.
  const openRequest = useRef(request);
  useEffect(() => {
    openRequest.current = request;
    // Gone with the page: a late answer mustn't act on the next one.
    return () => {
      openRequest.current = null;
    };
  });
  const start = useRef<HTMLDivElement>(null);
  const justQueued = useRef(false);

  const handleQueued = (from: ReportDrawerRequest, reportId: string) => {
    const wasOpen = openRequest.current === from;
    if (wasOpen) {
      justQueued.current = true;
      onClose();
    }
    onQueued?.(reportId, wasOpen);
  };

  const handleFailed = (
    from: ReportDrawerRequest,
    message: string,
    failure: StartFailure,
  ) => {
    if (openRequest.current === from) return; // The form shows it.
    addUnstartedReport({
      type: SCOPE_REPORT_REGISTRY[from.type].prismaReportType,
      href: reportDrawerHref(from.type),
      message,
      failure,
    });
  };

  return (
    <ActionDrawer
      open={request !== null}
      onClose={onClose}
      title={current ? SCOPE_REPORT_UI[current.type].gridTitle : null}
      description={
        current ? SCOPE_REPORT_UI[current.type].gridDescription : null
      }
      // Focus starts above the form and stays put while it loads, so the
      // next Tab goes to the first field.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        start.current?.focus();
      }}
      onCloseAutoFocus={(event) => {
        const queued = justQueued.current;
        justQueued.current = false;
        const trigger = shown?.request.returnFocusTo;
        const usable = trigger?.isConnected ? trigger : null;
        const fallback = fallbackFocus?.() ?? null;
        const target = queued ? (fallback ?? usable) : (usable ?? fallback);
        if (target) {
          event.preventDefault();
          target.focus();
        }
      }}
    >
      {current && (
        <DrawerContent
          key={shown?.generation}
          startRef={start}
          request={current}
          formData={formData}
          onQueued={(reportId) => handleQueued(current, reportId)}
          onFailed={(message, failure) =>
            handleFailed(current, message, failure)
          }
          onClose={onClose}
        />
      )}
    </ActionDrawer>
  );
}

function DrawerContent({
  startRef,
  request,
  formData: { state, reload },
  onQueued,
  onFailed,
  onClose,
}: {
  startRef: React.RefObject<HTMLDivElement | null>;
  request: ReportDrawerRequest;
  formData: ReturnType<typeof useReportFormData>;
  onQueued: (reportId: string) => void;
  onFailed: (message: string, failure: StartFailure) => void;
  onClose: () => void;
}) {
  const retry = () => {
    // Its button goes away while loading.
    startRef.current?.focus();
    reload();
  };

  let content: React.ReactNode;
  if (state.status === "loading") {
    content = (
      <ActionDrawerBody>
        <LoadingRegion label="Loading the form" className="space-y-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-10 w-full" />
            </div>
          ))}
        </LoadingRegion>
      </ActionDrawerBody>
    );
  } else if (state.status === "error") {
    content = (
      <Message
        onClose={onClose}
        action={<Button onClick={retry}>Try again</Button>}
      >
        <ActionDrawerAlert title="Couldn't load the form">
          Try again in a moment.
        </ActionDrawerAlert>
      </Message>
    );
  } else if (
    state.status === "denied" ||
    !hasPrivilegeFor(
      state.data.privilegeLevel,
      SCOPE_REPORT_UI[request.type].minPrivilege,
    )
  ) {
    content = (
      <Message onClose={onClose}>
        <p className="text-sm text-slate-600">
          Your role can&apos;t generate this report. If you think you should
          have access, ask an Admin.
        </p>
      </Message>
    );
  } else {
    content = (
      <ScopedReportForm
        type={request.type}
        committeeLists={state.data.committeeLists}
        leaderAssignments={state.data.leaderAssignments}
        userPrivilegeLevel={state.data.privilegeLevel}
        initialScope={request.scope}
        initialOptions={request.options}
        onQueued={onQueued}
        onFailed={onFailed}
        onCancel={onClose}
      />
    );
  }

  return (
    <div
      ref={startRef}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col outline-none"
    >
      {content}
    </div>
  );
}

function Message({
  onClose,
  action,
  children,
}: {
  onClose: () => void;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <>
      <ActionDrawerBody>{children}</ActionDrawerBody>
      <ActionDrawerFooter>
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
        {action}
      </ActionDrawerFooter>
    </>
  );
}
