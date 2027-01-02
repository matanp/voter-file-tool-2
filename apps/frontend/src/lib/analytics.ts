import type { ExitReportKind, RemovalReason } from "@prisma/client";
import posthog from "posthog-js";
import {
  getPrismaReportType,
  type ReportTypeKey,
} from "@voter-file-tool/shared-validators";

/** How a submitted action ended. */
export type ActionOutcomeKind = "success" | "ineligible" | "error";

/**
 * Every custom PostHog event and its properties, in one place.
 *
 * Properties must never carry voter PII: no names, addresses, VRCNUMs, DOBs,
 * phone numbers or search values. Use field names, codes and counts.
 *
 * Every event also carries `privilege_level` (the signed-in user's Privilege),
 * registered as a super property when the user is identified.
 */
export interface AnalyticsEvents {
  /** A server mutation was refused or failed. */
  action_failed: {
    /** The endpoint, without `/api/`, e.g. `committee/add`. */
    action: string;
    /** A server error code (`INELIGIBLE`), else `http_<status>` or `network_error`. */
    error_code: string;
    http_status: number | null;
    /** Eligibility hard-stop codes, for `INELIGIBLE`. */
    reasons?: string[];
  };
  /** A /recordsearch search returned (or failed). */
  record_search_performed: {
    mode: "simple" | "advanced";
    /** Searchable field names only, never their values. */
    criteria_fields: string[];
    result_count: number | null;
    duration_ms: number;
    outcome: "success" | "error";
  };
  /** A voter's details opened: a result row chosen, or a table's "See more details". */
  voter_details_opened: {
    /** Top-level page, e.g. `recordsearch`, `petitions`. */
    from: string;
  };
  /** An Admin's direct add to a committee resolved. */
  committee_member_added: {
    outcome: ActionOutcomeKind;
    override_used: boolean;
    /** From opening the flow to the server's answer. */
    ms_in_flow: number;
  };
  /**
   * A Submission was sent for an Admin to accept or reject. The candidate is
   * not a member yet, so this is not `committee_member_added`.
   */
  submission_created: {
    /** True when the Submission names a member to replace. */
    replacement: boolean;
    outcome: ActionOutcomeKind;
    /** From opening the flow to the server's answer. */
    ms_in_flow: number;
  };
  /** An Admin removed a member or recorded their resignation. */
  committee_member_removed: {
    flow: "remove" | "resign";
    outcome: ActionOutcomeKind;
    /** The removal reason, or `RESIGNATION`. Null only if none was chosen. */
    reason: RemovalReason | "RESIGNATION" | null;
  };
  /**
   * A Leader's Exit Report was sent for an Admin to confirm or reject. The
   * member stays ACTIVE until confirmed, so this is not
   * `committee_member_removed`.
   */
  exit_report_submitted: {
    kind: ExitReportKind;
    outcome: ActionOutcomeKind;
    /** The removal reason, for a `REMOVAL` report. */
    reason: RemovalReason | null;
  };
  report_requested: ReportProps & ReportId;
  /** Recorded only in the tab that requested the report, by the top bar. */
  report_completed: ReportProps & ReportId & RunTime;
  report_failed: ReportProps & ReportId & RunTime;
  /**
   * A finished report was downloaded or opened: from /reports, from the top bar,
   * or by the form that requested it. When the file arrives isn't known.
   */
  report_downloaded: ReportId & {
    report_type: string;
    /** The file's extension, e.g. `pdf`, `xlsx`. */
    format: string | null;
    /** Saved to disk, opened in a new tab, or saved by the form without a click. */
    via: "download" | "view" | "auto";
    ms_since_request: number | null;
  };
  /** An Admin recorded a committee's petition result on /admin/petition-outcomes. */
  petition_outcome_recorded: {
    outcome: "success" | "error";
    /** Candidates with a Voter ID, the ones sent. */
    candidate_count: number;
  };
  /** A synchronous admin upload (weighted table, LTED crosswalk) finished. */
  admin_import_run: {
    /** The endpoint, without `/api/`, e.g. `admin/weightedTable/import`. */
    import_type: string;
    outcome: "success" | "error";
  };
}

interface ReportId {
  /** `Report.id`, which finds the report's stage timings. */
  report_id: string | null;
}

interface RunTime {
  /** From the server's request time to its finish time. */
  ms_since_request: number;
  /** From the user's click, so any upload counts, to this tab hearing how it ended. */
  ms_click_to_ready: number;
  /** After the job started, the tab was in the background, where it checks less often. */
  tab_was_hidden: boolean;
}

interface ReportProps {
  /** Prisma `ReportType`, e.g. `VoterList`, as /reports shows it. */
  report_type: string;
  /** The generateReport `type`, e.g. `voterList`, when known. */
  report_key: string | null;
  format: string | null;
}

export type AnalyticsEvent = keyof AnalyticsEvents;

export function track<E extends AnalyticsEvent>(
  event: E,
  properties: AnalyticsEvents[E],
): void {
  try {
    posthog.capture(event, properties);
  } catch {
    // Analytics must never break the app.
  }
}

/** `/api/committee/add` → `committee/add`. */
export function actionName(url: string): string {
  return url.replace(/^\/api\//, "").replace(/[?#].*$/, "");
}

const ERROR_CODE = /^[A-Z][A-Z0-9_]{2,}$/;

/**
 * The code to report for a failed request. Free-text server messages can
 * quote voter data, so only all-caps codes pass through.
 */
export function errorCode(
  serverError: unknown,
  httpStatus: number | null,
): string {
  if (typeof serverError === "string" && ERROR_CODE.test(serverError)) {
    return serverError;
  }
  return httpStatus === null ? "network_error" : `http_${httpStatus}`;
}

/** A drawer action's failure (or null) as an outcome. */
export function outcomeOf(
  failure: { kind: "ineligible" | "error" } | null,
): ActionOutcomeKind {
  return failure === null ? "success" : failure.kind;
}

/** The first path segment, e.g. `/recordsearch?x` → `recordsearch`. */
export function currentPage(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname.split("/")[1] ?? "";
}

// --- Report jobs ---------------------------------------------------------------

type ReportRequest = {
  report_type: string;
  report_key: string;
  format: string | null;
};

type PendingRequest = {
  request: ReportRequest;
  /** `performance.now()` readings. */
  clickedAt: number;
  heardAt?: number;
  tabWasHidden: boolean;
};

/** Jobs requested in this tab that haven't ended yet. */
const reportRequests = new Map<string, PendingRequest>();

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    for (const pending of reportRequests.values()) {
      if (pending.heardAt === undefined) pending.tabWasHidden = true;
    }
  });
}

/**
 * Call when generateReport accepts a job. Records `report_requested` and
 * remembers the job for `trackReportStatus`. `clickedAt` is the
 * `performance.now()` reading when the user asked for it.
 */
export function trackReportRequested(
  reportId: string | undefined,
  payload: { type?: unknown; format?: unknown } | undefined,
  clickedAt: number,
): void {
  const key = typeof payload?.type === "string" ? payload.type : "unknown";
  let reportType = key;
  try {
    reportType = getPrismaReportType(key as ReportTypeKey) ?? key;
  } catch {
    // Unknown key: report it as given.
  }
  const request: ReportRequest = {
    report_type: reportType,
    report_key: key,
    format: typeof payload?.format === "string" ? payload.format : null,
  };
  if (reportId) {
    reportRequests.set(reportId, {
      request,
      clickedAt,
      tabWasHidden: document.visibilityState === "hidden",
    });
  }
  track("report_requested", { ...request, report_id: reportId ?? null });
}

/**
 * Call when a form hears that its own report ended, which can be before the
 * top bar's next check. `trackReportStatus` then counts from here.
 */
export function noteReportHeard(reportId: string): void {
  const pending = reportRequests.get(reportId);
  if (pending) pending.heardAt ??= performance.now();
}

/** Call when a form saves its finished report's file without a click. */
export function trackAutoDownload(
  reportId: string,
  reportType: ReportTypeKey,
): void {
  track("report_downloaded", {
    report_id: reportId,
    report_type: getPrismaReportType(reportType),
    format: "xlsx",
    via: "auto",
    ms_since_request: null,
  });
}

/**
 * Call when a job has completed or failed. Records it once per request, and
 * only for jobs requested in this tab, so two open tabs don't both record it.
 */
export function trackReportStatus(
  reportId: string,
  status: "COMPLETED" | "FAILED",
  msSinceRequest: number,
): void {
  const pending = reportRequests.get(reportId);
  if (!pending) return;
  noteReportHeard(reportId);
  reportRequests.delete(reportId);
  const { request, clickedAt, heardAt = clickedAt, tabWasHidden } = pending;
  track(status === "COMPLETED" ? "report_completed" : "report_failed", {
    ...request,
    report_id: reportId,
    ms_since_request: msSinceRequest,
    ms_click_to_ready: Math.round(heardAt - clickedAt),
    tab_was_hidden: tabWasHidden,
  });
}
