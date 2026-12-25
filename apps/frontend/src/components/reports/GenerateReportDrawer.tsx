"use client";
/**
 * The Generate report drawer, opened from /reports and the committees
 * workspace: the shared `ActionDrawer` around `ScopedReportForm`, for any of
 * the scoped report types. Open it with `useReportDrawer`.
 *
 * Once the server accepts a job the drawer toasts and closes. It then follows
 * the job for as long as the page stays mounted, to say when the report is
 * ready or has failed.
 */
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { SCOPE_REPORT_REGISTRY } from "@voter-file-tool/shared-validators";
import {
  ActionDrawer,
  ActionDrawerAlert,
  ActionDrawerBody,
  ActionDrawerFooter,
} from "~/components/ui/action-drawer";
import { Button } from "~/components/ui/button";
import { LoadingRegion } from "~/components/ui/page-skeleton";
import { Skeleton } from "~/components/ui/skeleton";
import { ToastAction, type ToastActionElement } from "~/components/ui/toast";
import { toast } from "~/components/ui/use-toast";
import { useReportFormData } from "~/hooks/useReportFormData";
import { track } from "~/lib/analytics";
import { hasPrivilegeFor } from "~/lib/utils";
import { reportFileHref } from "./ReportRow";
import { ScopedReportForm, type QueuedReport } from "./ScopedReportForm";
import { SCOPE_REPORT_FORM_MESSAGES } from "./scopeReportFormSpecs";
import { SCOPE_REPORT_UI } from "./scopeReportUiRegistry";
import type { ReportDrawerRequest } from "./useReportDrawer";

// Brings in Ably, so load it when the drawer opens, not with the page.
const loadTracker = () =>
  import("~/app/components/ReportStatusTracker").then(
    (m) => m.ReportStatusTracker,
  );
// Without it the job still runs and /reports still polls, so a failed load
// mustn't take the page down.
const ReportStatusTracker = dynamic(
  () => loadTracker().catch((): typeof NoTracker => NoTracker),
  { ssr: false },
);
function NoTracker(_props: React.ComponentProps<TrackerComponent>) {
  return null;
}
type TrackerComponent = Awaited<ReturnType<typeof loadTracker>>;

/** Longer than a plain success toast: there's a link in it to reach. */
const TOAST_WITH_LINK_MS = 10_000;

export interface GenerateReportDrawerProps {
  /** The open drawer, or null when closed. */
  request: ReportDrawerRequest | null;
  onClose: () => void;
  /**
   * A job started. `drawerWasOpen` is false if the user closed the drawer
   * while the request was in flight.
   */
  onQueued?: (reportId: string, drawerWasOpen: boolean) => void;
  /** A job started here finished or failed. */
  onSettled?: () => void;
  /** The user opened or downloaded a report from its "ready" toast. */
  onOpened?: (reportId: string) => void;
  /** An action for the "Report queued" toast, e.g. a link to /reports. */
  queuedAction?: ToastActionElement;
  /**
   * Where focus goes after a report starts, and whenever `returnFocusTo` is
   * missing or gone. Without it, focus goes to `returnFocusTo`.
   */
  fallbackFocus?: () => HTMLElement | null;
}

type TrackedReport = QueuedReport & { requestedAt: number };

export function GenerateReportDrawer({
  request,
  onClose,
  onQueued,
  onSettled,
  onOpened,
  queuedAction,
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
  const [running, setRunning] = useState<TrackedReport[]>([]);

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
  const open = request !== null;
  useEffect(() => {
    // If this fails, the real load below tries again.
    if (open) void loadTracker().catch(() => undefined);
  }, [open]);

  const handleQueued = (from: ReportDrawerRequest, report: QueuedReport) => {
    const messages = SCOPE_REPORT_FORM_MESSAGES[report.type];
    setRunning((prev) => [...prev, { ...report, requestedAt: Date.now() }]);
    toast({
      title: messages.toastStartedTitle,
      description: messages.toastStartedDescription,
      variant: "success",
      ...(queuedAction
        ? { action: queuedAction, duration: TOAST_WITH_LINK_MS }
        : {}),
    });
    const wasOpen = openRequest.current === from;
    if (wasOpen) {
      justQueued.current = true;
      onClose();
    }
    onQueued?.(report.reportId, wasOpen);
  };

  const handleFailed = (from: ReportDrawerRequest, message: string) => {
    if (openRequest.current === from) return; // The form shows it.
    toast({
      title: "Couldn't generate the report",
      description: message,
      variant: "destructive",
    });
  };

  const settle = (reportId: string) => {
    setRunning((prev) => prev.filter((r) => r.reportId !== reportId));
    onSettled?.();
  };

  return (
    <>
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
            onQueued={(report) => handleQueued(current, report)}
            onFailed={(message) => handleFailed(current, message)}
            onClose={onClose}
          />
        )}
      </ActionDrawer>
      {running.map((report) => (
        <ReportStatusTracker
          key={report.reportId}
          reportId={report.reportId}
          onComplete={() => {
            toast({
              description: SCOPE_REPORT_FORM_MESSAGES[report.type].successToast,
              variant: "success",
              duration: TOAST_WITH_LINK_MS,
              action: (
                <OpenReportAction
                  report={report}
                  onOpened={() => onOpened?.(report.reportId)}
                />
              ),
            });
            settle(report.reportId);
          }}
          // The message is the worker's raw error, so it isn't shown.
          onError={() => {
            toast({
              title: "Couldn't generate the report",
              description: `${SCOPE_REPORT_FORM_MESSAGES[report.type].errorFallback}. You can try again from the Reports page.`,
              variant: "destructive",
            });
            settle(report.reportId);
          }}
        />
      ))}
    </>
  );
}

/** "Open" for a PDF, "Download" for a spreadsheet. */
function OpenReportAction({
  report,
  onOpened,
}: {
  report: TrackedReport;
  onOpened: () => void;
}) {
  const inline = report.format === "pdf";
  return (
    <ToastAction asChild altText="Find it on the Reports page">
      <a
        href={reportFileHref(report.reportId, inline)}
        {...(inline ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        onClick={() => {
          track("report_downloaded", {
            report_type: SCOPE_REPORT_REGISTRY[report.type].prismaReportType,
            format: report.format,
            via: inline ? "view" : "download",
            ms_since_request: Date.now() - report.requestedAt,
          });
          onOpened();
        }}
        // A middle click opens the file too, but fires no `click`.
        onAuxClick={(event) => {
          if (event.button === 1) onOpened();
        }}
      >
        {inline ? "Open" : "Download"}
      </a>
    </ToastAction>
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
  onQueued: (report: QueuedReport) => void;
  onFailed: (message: string) => void;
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
