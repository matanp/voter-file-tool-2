"use client";
// PROTOTYPE - throwaway. Question: which row, preview and undo make /reports
// clean and fast? /reports?proto=now|tab|modal|pane&data=busy|few|new|long
// &undo=row|toast&fail=1. Made-up data; every save is a stub.
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check, ChevronLeft, ChevronRight, Download, ExternalLink, Eye, FileSpreadsheet,
  FileText, Globe, Loader2, Lock, MoreHorizontal, Pencil, RotateCw, Trash2, X, XCircle,
  ClipboardPen, History, Scale, UserRoundX, Users,
} from "lucide-react";
import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "~/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { ChipGroup, FilterChip } from "~/components/ui/filter-chip";
import { StatusBadge } from "~/components/ui/status-badge";
import { StatusPanel } from "~/components/ui/status-panel";
import { ToastAction } from "~/components/ui/toast";
import { toast } from "~/components/ui/use-toast";
import { cn } from "~/lib/utils";
import type { HubReport, ReportsHubData } from "~/lib/reportsHub";
import { NewReportMenu } from "../NewReportMenu";
import { formatFileSize, shortReportTitle } from "../ReportRow";
import { ReportsHub } from "../ReportsHub";
import { formatReportType } from "../reportUtils";
import { NEW_REPORT_LINKS } from "../reportTypeLinks";
import { fixtures, SCENARIOS, type Scenario } from "./fixtures";

const MODES = ["now", "tab", "modal", "pane"] as const;
type Mode = (typeof MODES)[number];
type Filter = "all" | "mine" | "public" | "failed";
const UNDO_MS = 8000;
const PDF = "/proto-sample.pdf";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const fullTitle = (r: HubReport) => r.title ?? `Untitled ${formatReportType(r.reportType)}`;
const shown = (r: HubReport) => shortReportTitle(fullTitle(r));

function when(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86_400_000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  const year = d.getFullYear() !== now.getFullYear();
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
  return year ? date : `${date}, ${time}`;
}

export function ProtoHub() {
  const params = useSearchParams();
  const mode = (params.get("proto") ?? "tab") as Mode;
  const scenario = (params.get("data") ?? "busy") as Scenario;
  const undo = params.get("undo") === "toast" ? "toast" : "row";
  const fail = params.get("fail") === "1";
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return (
    <div className="pb-20">
      {mode === "now" ? (
        <Now key={scenario} scenario={scenario} />
      ) : (
        <Hub key={`${mode}${scenario}${undo}${fail}`} mode={mode} scenario={scenario} undo={undo} fail={fail} />
      )}
      <Switcher mode={mode} scenario={scenario} undo={undo} fail={fail} />
    </div>
  );
}

/** Today's component on the same made-up data, for comparison. */
function Now({ scenario }: { scenario: Scenario }) {
  const all = fixtures(scenario);
  const isJob = (r: HubReport) => r.status !== "COMPLETED";
  const done = all.filter((r) => !isJob(r));
  const failed = all.filter((r) => r.status === "FAILED").length;
  const data: ReportsHubData = {
    filter: "all", pinned: all.filter(isJob), reports: done, page: 1, pageSize: 25, totalPages: 1,
    reportCount: done.length, jobsSignature: "",
    counts: { total: all.length - failed, running: 0, failed },
  };
  return <ReportsHub initial={data} requested={{ filter: "all", page: 1 }} />;
}

function Hub({ mode, scenario, undo, fail }: { mode: Mode; scenario: Scenario; undo: "row" | "toast"; fail: boolean }) {
  const [server, setReports] = useState(() => fixtures(scenario));
  // Unsaved changes sit on top of the server's list, so a reload mid-save can't flash the old name.
  const [pending, setPending] = useState<Record<string, Partial<HubReport>>>({});
  const reports = server.map((x) => (pending[x.id] ? { ...x, ...pending[x.id] } : x));
  // Test hook: what the job poll's reload does (fresh objects, server values).
  useEffect(() => {
    (window as unknown as { protoReload: () => void }).protoReload = () => setReports((rs) => rs.map((x) => ({ ...x })));
  }, []);
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<string | null>(null);
  const [gone, setGone] = useState<Record<string, true>>({});
  const [openId, setOpenId] = useState<string | null>(null);

  const patch = async (r: HubReport, change: Partial<HubReport>, failure: string) => {
    setPending((p) => ({ ...p, [r.id]: change }));
    await pause(600);
    if (!fail) setReports((rs) => rs.map((x) => (x.id === r.id ? { ...x, ...change } : x)));
    setPending(({ [r.id]: _, ...rest }) => rest);
    if (fail) toast({ title: failure, description: change.title ? `"${change.title}" wasn't saved.` : "Try again in a moment.", variant: "destructive" });
    return !fail;
  };
  const restore = useCallback((id: string) => {
    setGone(({ [id]: _, ...rest }) => rest);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-menu="${id}"]`)?.focus());
  }, []);
  const drop = useCallback((id: string) => {
    setReports((rs) => rs.filter((x) => x.id !== id));
  }, []);
  const remove = (r: HubReport) => {
    if (openId === r.id) setOpenId(null);
    setGone((g) => ({ ...g, [r.id]: true }));
    if (undo === "toast") {
      toast({
        title: `"${shown(r)}" deleted`, variant: "success", duration: UNDO_MS,
        action: <ToastAction altText="Undo delete" onClick={() => restore(r.id)} className="mt-1 w-fit">Undo</ToastAction>,
      });
    }
  };

  const alive = reports.filter((r) => !gone[r.id]);
  const inFilter = (r: HubReport) =>
    filter === "all" || (filter === "mine" ? r.mine && r.status !== "FAILED" : filter === "public" ? r.public : r.status === "FAILED");
  const rows = reports.filter((r) => inFilter(r) && (undo === "row" || !gone[r.id]));
  const failed = alive.filter((r) => r.status === "FAILED").length;
  const running = alive.filter((r) => r.status === "PROCESSING").length;
  const total = alive.length - failed;
  const open = reports.find((r) => r.id === openId) ?? null;
  const viewable = rows.filter((r) => r.fileType === "PDF" && !gone[r.id]);
  const step = (d: number) => {
    const i = viewable.findIndex((r) => r.id === openId);
    const next = viewable[i + d];
    if (next) setOpenId(next.id);
  };
  // Phones have no useful inline PDF viewer: always a new tab there.
  const openInPlace = (r: HubReport) => {
    if (mode === "tab" || !window.matchMedia("(min-width: 1024px)").matches) return false;
    setOpenId(r.id);
    return true;
  };

  const list = (
    <section className="min-w-0 flex-1 overflow-hidden rounded-md border bg-card">
      <PageHeader
        variant="compact" title="Reports" liveStats
        stats={reports.length === 0 ? [] : [`${total} ${total === 1 ? "report" : "reports"}`, running > 0 && `${running} generating`, failed > 0 && `${failed} failed`]}
        actions={reports.length === 0 ? null : <NewReportMenu />}
      />
      {reports.length === 0 ? (
        <FirstReport />
      ) : (
        <>
          <div className="border-b px-4 py-2">
            <ChipGroup aria-label="Show">
              {(["all", "mine", "public", "failed"] as const)
                .filter((k) => k !== "failed" || failed > 0 || filter === "failed")
                .map((k) => (
                  <FilterChip key={k} pressed={filter === k} onPressedChange={() => setFilter(k)} count={k === "failed" && failed ? failed : undefined}>
                    {k[0]!.toUpperCase() + k.slice(1)}
                  </FilterChip>
                ))}
            </ChipGroup>
          </div>
          {rows.length === 0 ? (
            <StatusPanel size="section" icon={FileText} headingLevel="h2" title={filter === "failed" ? "No failed reports" : "No reports here"}
              action={<Button variant="outline" size="sm" onClick={() => setFilter("all")}>Show all reports</Button>} />
          ) : (
            <ul aria-label="Reports">
              {rows.map((r) =>
                gone[r.id] ? (
                  <DeletedRow key={r.id} report={r} onUndo={() => restore(r.id)} onExpire={() => drop(r.id)} />
                ) : (
                  <Row key={r.id} report={r} compact={mode === "pane" && !!open} selected={openId === r.id}
                    editing={editing === r.id} onEdit={(on) => setEditing(on ? r.id : null)}
                    onReopen={() => setEditing((e) => e ?? r.id)}
                    onOpen={openInPlace} onDelete={() => remove(r)}
                    onRename={(title) => patch(r, { title }, "Couldn't rename the report")}
                    onToggle={() => void patch(r, { public: !r.public }, "Couldn't change who can see the report")} />
                ),
              )}
            </ul>
          )}
        </>
      )}
    </section>
  );

  return (
    <div className="flex items-start gap-3">
      {list}
      {mode === "pane" && open && (
        <aside aria-label={`Preview of ${shown(open)}`} className="sticky top-2 flex h-[calc(100vh-8rem)] w-[52%] shrink-0 flex-col overflow-hidden rounded-md border bg-card">
          <ViewerBar report={open} onClose={() => setOpenId(null)} />
          <iframe title={shown(open)} src={`${PDF}#navpanes=0&view=FitH`} className="w-full flex-1" />
        </aside>
      )}
      {mode === "modal" && (
        <Dialog open={!!open} onOpenChange={(o) => !o && setOpenId(null)}>
          <DialogContent
            className="flex h-[90vh] max-w-5xl flex-col gap-0 overflow-hidden p-0 [&>button:last-child]:hidden"
            onKeyDown={(e) => { if (e.key === "ArrowRight") step(1); if (e.key === "ArrowLeft") step(-1); }}
          >
            <DialogTitle className="sr-only">{open ? shown(open) : ""}</DialogTitle>
            <DialogDescription className="sr-only">PDF preview</DialogDescription>
            {open && <ViewerBar report={open} onClose={() => setOpenId(null)} onStep={step}
              first={viewable[0]?.id === open.id} last={viewable.at(-1)?.id === open.id} />}
            <iframe title="Report PDF" src={`${PDF}#navpanes=0&view=FitH`} className="w-full flex-1" />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function ViewerBar({ report, onClose, onStep, first, last }: { report: HubReport; onClose: () => void; onStep?: (d: number) => void; first?: boolean; last?: boolean }) {
  return (
    <div className="flex items-center gap-1 border-b px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{shown(report)}</p>
        <p className="truncate text-xs text-muted-foreground">{when(report.requestedAt)} · {formatFileSize(report.fileSize)}</p>
      </div>
      {onStep && (
        <>
          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Newer report" disabled={first} onClick={() => onStep(-1)}><ChevronLeft className="h-4 w-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Older report" disabled={last} onClick={() => onStep(1)}><ChevronRight className="h-4 w-4" /></Button>
        </>
      )}
      <Button asChild variant="ghost" size="icon" className="h-8 w-8"><a href={PDF} target="_blank" rel="noreferrer" aria-label="Open in new tab"><ExternalLink className="h-4 w-4" /></a></Button>
      <Button asChild variant="outline" size="sm" className="h-8"><a href={PDF} download><Download className="mr-1.5 h-3.5 w-3.5" />Download</a></Button>
      <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Close" onClick={onClose}><X className="h-4 w-4" /></Button>
    </div>
  );
}

function Row({ report: r, compact, selected, editing, onEdit, onReopen, onOpen, onDelete, onRename, onToggle }: {
  report: HubReport; compact: boolean; selected: boolean; editing: boolean; onEdit: (on: boolean) => void; onReopen: () => void;
  onOpen: (r: HubReport) => boolean; onDelete: () => void; onRename: (t: string) => Promise<boolean>; onToggle: () => void;
}) {
  const menu = useRef<HTMLButtonElement>(null);
  const toEdit = useRef(false);
  // A failed save reopens the editor with what the user typed.
  const [draft, setDraft] = useState<string | null>(null);
  const title = shown(r);
  const type = formatReportType(r.reportType);
  const isPdf = r.fileType === "PDF";
  const Icon = r.fileType === "XLSX" ? FileSpreadsheet : FileText;
  // "Open" leaves the page only in tab mode.
  const OpenIcon = useSearchParams().get("proto") === "tab" ? ExternalLink : Eye;
  const file = isPdf
    ? { href: PDF, target: "_blank", rel: "noreferrer", onClick: (e: React.MouseEvent) => { if (!e.metaKey && !e.ctrlKey && onOpen(r)) e.preventDefault(); } }
    : { href: PDF, download: `${title}.xlsx` };
  const done = () => { onEdit(false); requestAnimationFrame(() => menu.current?.focus()); };

  return (
    <li className={cn("group flex min-h-[3.0625rem] items-center md:min-h-[2.5625rem] gap-3 border-b border-slate-100 px-4 py-1.5 last:border-b-0 hover:bg-slate-50 has-[[data-menu][data-state=open]]:bg-slate-100", selected && "bg-info-bg hover:bg-info-bg", editing && "bg-slate-100 hover:bg-slate-100")}>
      <span className="grid w-4 shrink-0 place-items-center">
        {editing ? <Pencil className="h-4 w-4 text-foreground" aria-hidden />
          : r.status === "FAILED" ? <XCircle className="h-4 w-4 text-danger-solid" aria-hidden />
          : r.status === "PROCESSING" ? <Loader2 className="h-4 w-4 animate-spin text-info-solid" aria-hidden />
          : <RowIcon report={r} icon={Icon} />}
      </span>
      {editing ? (
        <RenameField report={r} draft={draft} onCancel={() => { setDraft(null); done(); }}
          onSave={(t) => { setDraft(null); done(); if (t !== title) void onRename(t).then((ok) => { if (!ok) { setDraft(t); onReopen(); } }); }} />
      ) : (
        <>
          <div className="min-w-0 flex-1 md:flex md:items-center md:gap-4">
            <div className="flex min-w-0 items-baseline gap-2 md:flex-1">
              {r.hasFile ? <a {...file} title={fullTitle(r)} className="truncate text-sm font-medium underline-offset-2 hover:underline">{title}</a>
                : <p className="truncate text-sm font-medium">{title}</p>}
              {title.toLowerCase() !== type.toLowerCase() && r.title && !compact && <span className="hidden shrink-0 text-xs text-muted-foreground md:inline">{type}</span>}
              {r.public && <StatusBadge tone="neutral">Public</StatusBadge>}
              {r.author && !compact && <span className="hidden truncate text-xs text-muted-foreground md:inline">by {r.author}</span>}
              {r.mine && r.hasFile && !compact && (
                <button type="button" tabIndex={-1} aria-hidden title="Rename" data-pencil={r.id} onClick={() => { setDraft(null); onEdit(true); }}
                  className="hidden shrink-0 self-center rounded p-1 text-muted-foreground opacity-0 hover:bg-slate-200 hover:text-foreground group-hover:opacity-100 md:block">
                  <Pencil className="h-3.5 w-3.5" /></button>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {r.status === "FAILED" ? <StatusBadge tone="danger">Failed</StatusBadge>
                : r.status === "PROCESSING" ? <StatusBadge tone="info">Generating…</StatusBadge>
                : <span className={cn("w-9", compact && "hidden")}>{r.fileType}</span>}
              <span className="shrink-0 whitespace-nowrap tabular-nums md:w-36 md:text-right">{when(r.requestedAt)}</span>
              <span className="truncate md:hidden">{r.author ? `by ${r.author}` : r.title && title.toLowerCase() !== type.toLowerCase() ? type : null}</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {r.status === "PROCESSING" ? <span className="w-7 md:w-28" /> : !compact && (
              <Button asChild variant="outline" size="sm" className="h-7 w-7 p-0 text-xs md:w-28 md:px-3">
                {r.status === "FAILED" ? <Link href="/reports?proto=tab"><RotateCw className="h-3.5 w-3.5 md:mr-1.5" /><span className="max-md:sr-only">Try again</span></Link>
                  : <a {...file} aria-label={`${isPdf ? "Open" : "Download"} ${fullTitle(r)}`}>
                    {isPdf ? <OpenIcon className="h-3.5 w-3.5 md:mr-1.5" /> : <Download className="h-3.5 w-3.5 md:mr-1.5" />}
                    <span className="max-md:hidden">{isPdf ? "Open" : "Download"}</span></a>}
              </Button>
            )}
            {r.status === "PROCESSING" ? <span className="w-7" /> : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button ref={menu} data-menu={r.id} variant="ghost" size="icon" className="h-7 w-7" aria-label={`More actions for ${fullTitle(r)}`}><MoreHorizontal className="h-4 w-4" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-44" onCloseAutoFocus={(e) => { if (toEdit.current) { e.preventDefault(); toEdit.current = false; } }}>
                  {isPdf && <DropdownMenuItem asChild><a href={PDF} download><MenuIcon icon={Download} />Download</a></DropdownMenuItem>}
                  {r.mine && r.hasFile && (
                    <>
                      <DropdownMenuItem onSelect={() => { toEdit.current = true; setDraft(null); onEdit(true); }}><MenuIcon icon={Pencil} />Rename</DropdownMenuItem>
                      <DropdownMenuItem onSelect={onToggle}><MenuIcon icon={r.public ? Lock : Globe} />{r.public ? "Make private" : "Make public"}</DropdownMenuItem>
                    </>
                  )}
                  {r.mine && (
                    <>
                      {r.hasFile && <DropdownMenuSeparator />}
                      <DropdownMenuItem onSelect={onDelete} className="text-danger-fg focus:bg-danger-bg focus:text-danger-fg"><Trash2 className="mr-2 h-4 w-4" aria-hidden />Delete</DropdownMenuItem>
                    </>
                  )}
                  {r.fileSize && (
                    <>
                      <DropdownMenuSeparator />
                      <p className="px-2 py-1 text-xs text-muted-foreground">{r.fileType} · {formatFileSize(r.fileSize)}</p>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </>
      )}
    </li>
  );
}

/** icons=gray | format (PDF / spreadsheet) | type (one icon and tint per report type) */
const TYPE_LOOK: Partial<Record<HubReport["reportType"], [typeof Globe, string]>> = {
  CommitteeReport: [Users, "bg-blue-50 text-blue-700"],
  SignInSheet: [ClipboardPen, "bg-violet-50 text-violet-700"],
  DesignationWeightSummary: [Scale, "bg-amber-50 text-amber-700"],
  VacancyReport: [UserRoundX, "bg-teal-50 text-teal-700"],
  ChangesReport: [History, "bg-pink-50 text-pink-700"],
};
function RowIcon({ report, icon: I }: { report: HubReport; icon: typeof Globe }) {
  const look = useSearchParams().get("icons") ?? "type";
  if (look === "format") return <I className={cn("h-4 w-4", report.fileType === "XLSX" ? "text-emerald-600" : "text-blue-600")} aria-hidden />;
  const [T, tint] = TYPE_LOOK[report.reportType] ?? [I, "bg-slate-100 text-slate-600"];
  if (look === "type") return <span className={cn("grid h-6 w-6 place-items-center rounded", tint)}><T className="h-3.5 w-3.5" aria-hidden /></span>;
  return <I className="h-4 w-4 text-muted-foreground" aria-hidden />;
}

function MenuIcon({ icon: I }: { icon: typeof Globe }) {
  return <I className="mr-2 h-4 w-4 text-muted-foreground" aria-hidden />;
}

function RenameField({ report, draft, onSave, onCancel }: { report: HubReport; draft: string | null; onSave: (t: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(draft ?? (report.title ? shown(report) : ""));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  return (
    <form className="flex min-w-0 flex-1 items-center gap-1" onSubmit={(e) => { e.preventDefault(); const t = value.trim(); if (t) onSave(t); }}>
      <input ref={input} value={value} maxLength={200} onChange={(e) => setValue(e.target.value)} placeholder={fullTitle(report)}
        onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Escape") onCancel(); }}
        aria-label={`New name for ${fullTitle(report)}`} className="-ml-[9px] h-7 min-w-0 flex-1 rounded border border-slate-400 bg-white px-2 text-base font-medium outline-none focus:ring-2 focus:ring-ring md:text-sm" />
      <Button type="submit" size="sm" className="h-8 w-9 px-2 text-xs md:h-7 md:w-auto" disabled={!value.trim()}><Check className="h-3.5 w-3.5 shrink-0 md:mr-1" /><span className="max-md:sr-only">Save</span></Button>
      <Button type="button" variant="ghost" size="sm" className="h-8 w-9 px-2 text-xs md:h-7 md:w-auto" onClick={onCancel}><X className="h-3.5 w-3.5 shrink-0 md:hidden" /><span className="max-md:sr-only">Cancel</span></Button>
    </form>
  );
}

/** The discrepancy page's idea: the row itself says what happened and offers Undo. */
function DeletedRow({ report, onUndo, onExpire }: { report: HubReport; onUndo: () => void; onExpire: () => void }) {
  const [held, setHeld] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const t = setTimeout(() => button.current?.focus(), 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (held) return;
    const t = setTimeout(onExpire, UNDO_MS);
    return () => clearTimeout(t);
  }, [held, onExpire]);
  return (
    <li onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}
      className="flex min-h-[3.0625rem] items-center md:min-h-[2.5625rem] gap-3 border-b border-slate-100 bg-slate-50 px-4 py-1.5 text-sm text-muted-foreground last:border-b-0">
      <Trash2 className="h-4 w-4 shrink-0" aria-hidden />
      <span role="status" className="min-w-0 flex-1 truncate">Deleted &ldquo;{shown(report)}&rdquo;</span>
      <Button ref={button} variant="outline" size="sm" className="h-7 text-xs md:mr-8 md:w-28" onClick={onUndo}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && setHeld(true)} onBlur={() => setHeld(false)}>Undo</Button>
    </li>
  );
}

function FirstReport() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h2 className="text-center text-base font-semibold">Make your first report</h2>
      <p className="mt-1 text-center text-sm text-muted-foreground">Pick one to start. It shows up here when it&apos;s ready.</p>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {NEW_REPORT_LINKS.filter((l) => !l.fullPage).slice(0, 4).map((l) => (
          <li key={l.href}>
            <Link href={l.href} className="block h-full rounded-md border p-3 hover:bg-slate-50">
              <span className="block text-sm font-medium">{l.title}</span>
              <span className="block text-xs text-muted-foreground">{l.description}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex justify-center"><NewReportMenu /></div>
    </div>
  );
}

function Switcher({ mode, scenario, undo, fail }: { mode: Mode; scenario: Scenario; undo: string; fail: boolean }) {
  const router = useRouter();
  const useIcons = useSearchParams().get("icons") ?? "type";
  const go = (c: Record<string, string>) =>
    router.replace(`/reports?${new URLSearchParams({ icons: useIcons, proto: mode, data: scenario, undo, fail: fail ? "1" : "0", ...c }).toString()}`);
  const group = (key: string, values: readonly string[], current: string) => (
    <span className="flex items-center gap-1"><b className="font-normal opacity-60">{key}</b>
      {values.map((v) => <button key={v} type="button" onClick={() => go({ [key]: v })} className={cn("rounded-full px-2 py-0.5", v === current ? "bg-white text-black" : "hover:bg-white/20")}>{v}</button>)}
    </span>
  );
  return (
    <div className="fixed bottom-3 left-1/2 z-[60] flex w-max max-w-[95vw] -translate-x-1/2 flex-wrap justify-center gap-x-4 gap-y-1 rounded-2xl bg-purple-900 px-4 py-2 text-xs text-white shadow-lg">
      {group("proto", MODES, mode)}{group("data", SCENARIOS, scenario)}{group("undo", ["row", "toast"], undo)}{group("fail", ["0", "1"], fail ? "1" : "0")}{group("icons", ["gray", "format", "type"], useIcons)}
    </div>
  );
}
