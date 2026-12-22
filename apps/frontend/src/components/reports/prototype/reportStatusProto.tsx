"use client";
/**
 * PROTOTYPE, throwaway. Where should "your report is ready" show if not in a toast?
 * Switch with ?variant= on any page (now, A, B, C). Reports here are made up: the form
 * doesn't reach the server, a report "finishes" after 8 s, and nothing is stored outside
 * this tab.
 *
 *   now  today's toasts
 *   A    a count on the Reports link; a dot on the phone's menu button
 *   B    a status button beside the avatar that opens a list of recent reports
 *   C    a one-line message inside the top bar, with Open in it
 */
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  SCOPE_REPORT_REGISTRY,
  type ScopeReportType,
} from "@voter-file-tool/shared-validators";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  X,
  XCircle,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { ToastAction } from "~/components/ui/toast";
import { toast } from "~/components/ui/use-toast";
import type { HubReport } from "~/lib/reportsHub";
import { cn } from "~/lib/utils";
import { SCOPE_REPORT_UI } from "../scopeReportUiRegistry";

export type Variant = "now" | "A" | "B" | "C";
const VARIANTS: Record<Variant, string> = {
  now: "Today: toasts",
  A: "Count on the Reports link",
  B: "Status button and list",
  C: "Message in the top bar",
};
const KEYS = Object.keys(VARIANTS) as Variant[];

type Job = {
  id: string;
  type: ScopeReportType;
  pdf: boolean;
  status: "running" | "ready" | "failed";
  seen: boolean;
  at: number;
};
type State = { variant: Variant; jobs: Job[]; said: string };

const EMPTY: State = { variant: "A", jobs: [], said: "" };
let state = EMPTY;
let loaded = false;
const subs = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  sessionStorage.setItem("proto-report-status", JSON.stringify(state));
  subs.forEach((f) => f());
};
const nameOf = (job: Job) => SCOPE_REPORT_UI[job.type].gridTitle;
const patch = (id: string, change: Partial<Job>) =>
  set({ jobs: state.jobs.map((j) => (j.id === id ? { ...j, ...change } : j)) });

export function useProto(): State {
  return React.useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
    () => EMPTY,
  );
}

function settle(id: string, status: "ready" | "failed") {
  const job = state.jobs.find((j) => j.id === id);
  if (job?.status !== "running") return;
  const onReports = window.location.pathname === "/reports";
  patch(id, { status, seen: onReports });
  const text =
    status === "ready" ? `${nameOf(job)} is ready` : `${nameOf(job)} failed`;
  if (state.variant !== "now") set({ said: text });
  else if (status === "ready")
    toast({
      description: text,
      variant: "success",
      duration: 10_000,
      action: (
        <ToastAction altText="Find it on the Reports page" onClick={() => open(job)}>
          Open
        </ToastAction>
      ),
    });
  else toast({ title: text, variant: "destructive" });
}

/** Stands in for the server accepting a report from the form. */
export function startProtoReport(type: ScopeReportType, pdf = true): string {
  const id = `proto-${Date.now()}`;
  set({
    jobs: [
      { id, type, pdf, status: "running", seen: true, at: Date.now() },
      ...state.jobs,
    ],
    said: "",
  });
  setTimeout(() => settle(id, "ready"), 8000);
  return id;
}

function open(job: Job) {
  patch(job.id, { seen: true });
  const page = `<title>${nameOf(job)}</title><body style="font:16px system-ui;padding:3rem"><h1>${nameOf(job)}</h1><p>Prototype: the real file would open here.</p>`;
  window.open(URL.createObjectURL(new Blob([page], { type: "text/html" })));
}

/** The made-up reports as rows for the Reports page. */
export function useProtoRows(): HubReport[] {
  return useProto().jobs.map((j) => ({
    id: j.id,
    title: nameOf(j),
    reportType: SCOPE_REPORT_REGISTRY[j.type].prismaReportType,
    status:
      j.status === "running" ? "PROCESSING" : j.status === "ready" ? "COMPLETED" : "FAILED",
    fileType: j.pdf ? "PDF" : "XLSX",
    hasFile: j.status === "ready",
    public: false,
    mine: true,
    author: null,
    requestedAt: new Date(j.at).toISOString(),
    importStats: null,
    lost: false,
    refusal: null,
  }));
}

function summary(jobs: Job[]) {
  const unseen = jobs.filter((j) => !j.seen);
  return {
    running: jobs.filter((j) => j.status === "running").length,
    ready: unseen.filter((j) => j.status === "ready").length,
    failed: unseen.filter((j) => j.status === "failed").length,
  };
}

const PILL =
  "ml-1.5 inline-flex h-5 items-center gap-1 rounded-full px-1.5 text-[11px] font-semibold";

/** A: beside the word Reports, in the bar and in the phone menu. */
export function NavCount() {
  const { variant, jobs } = useProto();
  const { running, ready, failed } = summary(jobs);
  if (variant !== "A") return null;
  return (
    <>
      {ready > 0 && (
        <span className={cn(PILL, "bg-emerald-100 text-emerald-800")}>{ready} ready</span>
      )}
      {failed > 0 && (
        <span className={cn(PILL, "bg-red-100 text-red-800")}>{failed} failed</span>
      )}
      {running > 0 && (
        <Loader2 className="ml-1.5 h-3.5 w-3.5 animate-spin text-info-solid" aria-label="Generating" />
      )}
    </>
  );
}

/** A, phones: a dot on the menu button. */
export function MenuDot() {
  const { variant, jobs } = useProto();
  const { running, ready, failed } = summary(jobs);
  if (variant !== "A" || running + ready + failed === 0) return null;
  return (
    <span
      className={cn(
        "absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-white",
        failed ? "bg-red-600" : ready ? "bg-emerald-600" : "animate-pulse bg-sky-500",
      )}
    />
  );
}

function JobIcon({ job }: { job: Job }) {
  if (job.status === "running")
    return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-info-solid" aria-hidden />;
  if (job.status === "failed")
    return <XCircle className="h-4 w-4 shrink-0 text-danger-solid" aria-hidden />;
  return <CheckCircle2 className="h-4 w-4 shrink-0 text-success-solid" aria-hidden />;
}

const ROW_ACTION =
  "rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-slate-100";

/** B: beside the avatar, at every width. */
export function StatusButton() {
  const { variant, jobs } = useProto();
  const [isOpen, setIsOpen] = React.useState(false);
  const { running, ready, failed } = summary(jobs);
  if (variant !== "B" || jobs.length === 0) return null;
  const label = failed
    ? `${failed} failed`
    : ready
      ? `${ready} ready`
      : running
        ? "Generating"
        : "";
  return (
    <Popover
      open={isOpen}
      onOpenChange={(next) => {
        setIsOpen(next);
        if (!next) set({ jobs: state.jobs.map((j) => ({ ...j, seen: true })) });
      }}
    >
      <PopoverTrigger
        aria-label={`Recent reports${label ? `: ${label}` : ""}`}
        className={cn(
          "flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold hover:bg-slate-50",
          failed
            ? "border-red-200 bg-red-50 text-red-800"
            : ready && "border-emerald-200 bg-emerald-50 text-emerald-800",
        )}
      >
        {running ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <FileText className="h-4 w-4" aria-hidden />
        )}
        <span className={cn(label === "Generating" && "max-lg:hidden")}>{label}</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-1rem)] p-0">
        <p className="border-b px-3 py-2 text-xs font-semibold">Recent reports</p>
        <ul>
          {jobs.slice(0, 5).map((job) => (
            <li key={job.id} className="flex items-center gap-2 border-b px-3 py-2 text-sm">
              <JobIcon job={job} />
              <span className={cn("min-w-0 flex-1 truncate", !job.seen && "font-semibold")}>
                {nameOf(job)}
              </span>
              {job.status === "ready" && (
                <button type="button" className={ROW_ACTION} onClick={() => open(job)}>
                  Open
                </button>
              )}
              {job.status === "failed" && (
                <Link href="/reports" className={ROW_ACTION} onClick={() => setIsOpen(false)}>
                  Try again
                </Link>
              )}
            </li>
          ))}
        </ul>
        <Link
          href="/reports"
          className="block px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground"
          onClick={() => setIsOpen(false)}
        >
          All reports
        </Link>
      </PopoverContent>
    </Popover>
  );
}

/** C: what the bar says now, if anything. */
function useBarMessage(): { job: Job; more: number } | null {
  const { variant, jobs } = useProto();
  if (variant !== "C") return null;
  const unseen = jobs.filter((j) => !j.seen);
  const job = unseen[0] ?? jobs.find((j) => j.status === "running");
  return job ? { job, more: Math.max(0, unseen.length - 1) } : null;
}

export function useHidesProductName(): boolean {
  const { variant, jobs } = useProto();
  const message = useBarMessage();
  return message !== null || (variant === "B" && jobs.length > 0);
}

/** C: in the bar's empty middle; on phones it takes the product name's place. */
export function BarMessage() {
  const message = useBarMessage();
  if (!message) return <span className="ml-auto" />;
  const { job, more } = message;
  return (
    <div className="ml-auto flex min-w-0 items-center gap-2 text-sm">
      <JobIcon job={job} />
      <span className="min-w-0 truncate">
        {job.status === "running"
          ? `Generating ${nameOf(job)}`
          : `${nameOf(job)} ${job.status === "ready" ? "is ready" : "failed"}`}
      </span>
      {job.status === "ready" && (
        <button type="button" className={ROW_ACTION} onClick={() => open(job)}>
          Open
        </button>
      )}
      {job.status === "failed" && (
        <Link href="/reports" className={cn(ROW_ACTION, "whitespace-nowrap")}>
          Try again
        </Link>
      )}
      {more > 0 && (
        <Link href="/reports" className="whitespace-nowrap text-xs text-muted-foreground underline">
          +{more} more
        </Link>
      )}
      {job.status !== "running" && (
        <button
          type="button"
          aria-label="Dismiss"
          className="rounded p-1 text-slate-500 hover:bg-slate-100"
          onClick={() => patch(job.id, { seen: true })}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

const DEMO: ScopeReportType[] = ["signInSheet", "designationWeightSummary", "committeeRoster"];

/** Mounted once in the layout: the switcher, and the screen-reader announcement. */
export function ProtoSwitcher() {
  const { variant, jobs, said } = useProto();
  const pathname = usePathname();
  const pick = React.useCallback((step: number) => {
    const next = KEYS[(KEYS.indexOf(state.variant) + step + KEYS.length) % KEYS.length]!;
    set({ variant: next });
  }, []);

  React.useEffect(() => {
    if (!loaded) {
      loaded = true;
      const saved = sessionStorage.getItem("proto-report-status");
      if (saved) set(JSON.parse(saved) as State);
      const asked = new URLSearchParams(location.search).get("variant") as Variant;
      if (KEYS.includes(asked)) set({ variant: asked });
      // A reload loses the timers.
      state.jobs
        .filter((j) => j.status === "running")
        .forEach((j) => setTimeout(() => settle(j.id, "ready"), 4000));
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,select,[contenteditable],[role=menu],[role=tablist],[role=radiogroup]")) return;
      if (e.key === "ArrowLeft") pick(-1);
      if (e.key === "ArrowRight") pick(1);
    };
    // The rows' file links have no file behind them here.
    const onClick = (e: MouseEvent) => {
      const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
      const id = href && /\/api\/reports\/(proto-\d+)\/file/.exec(href)?.[1];
      const job = id && state.jobs.find((j) => j.id === id);
      if (!job) return;
      e.preventDefault();
      open(job);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick, true);
    };
  }, [pick]);

  // Keeps the URL shareable, on whatever page this is.
  React.useEffect(() => {
    if (!loaded) return;
    const url = new URL(location.href);
    url.searchParams.set("variant", variant);
    history.replaceState(history.state, "", url);
  }, [variant, pathname]);

  // The Reports page shows them all.
  React.useEffect(() => {
    if (pathname === "/reports" && state.jobs.some((j) => !j.seen))
      set({ jobs: state.jobs.map((j) => ({ ...j, seen: true })) });
  }, [pathname]);

  if (process.env.NODE_ENV === "production") return null;
  const running = jobs.find((j) => j.status === "running");
  const button = "rounded px-2 py-1 hover:bg-white/20 disabled:opacity-40";
  return (
    <>
      <div role="status" className="sr-only">
        {said}
      </div>
      <div
        data-proto-bar=""
        className="fixed bottom-3 left-1/2 z-40 flex -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl bg-fuchsia-900 px-3 py-1.5 text-xs text-white shadow-xl max-sm:w-[calc(100vw-1rem)]"
      >
        <button type="button" className={button} aria-label="Previous variant" onClick={() => pick(-1)}>
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="min-w-48 text-center font-semibold">
          {variant} ({VARIANTS[variant]})
        </span>
        <button type="button" className={button} aria-label="Next variant" onClick={() => pick(1)}>
          <ChevronRight className="h-4 w-4" />
        </button>
        <span className="mx-1 opacity-50">|</span>
        <button type="button" className={button} onClick={() => startProtoReport(DEMO[jobs.length % DEMO.length]!)}>
          Start one
        </button>
        <button type="button" className={button} disabled={!running} onClick={() => running && settle(running.id, "ready")}>
          Finish
        </button>
        <button type="button" className={button} disabled={!running} onClick={() => running && settle(running.id, "failed")}>
          Fail
        </button>
        <button type="button" className={button} onClick={() => set({ jobs: [], said: "" })}>
          Reset
        </button>
      </div>
    </>
  );
}
