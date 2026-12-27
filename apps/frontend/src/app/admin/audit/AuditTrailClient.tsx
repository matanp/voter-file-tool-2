"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useApiQuery } from "~/hooks/useApiQuery";
import { formatInstantDateTime } from "~/lib/dateUtils";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { ComboboxDropdown } from "~/components/ui/ComboBox";
import { useToast } from "~/components/ui/use-toast";
import { buildSummary, AUDIT_ACTION_LABELS, AUDIT_ENTITY_TYPE_OPTIONS, formatEntityTypeLabel } from "./auditUtils";
import { AuditDetailDrawer } from "./AuditDetailDrawer";
import { toAuditAction } from "./auditFilterState";
import { useAuditFilters } from "./useAuditFilters";
import type { AuditAction } from "@prisma/client";
import {
  fetchApi,
  parseApiResponse,
  readableErrorMessage,
} from "~/lib/apiError";

type AuditLogItem = {
  id: string;
  userId: string;
  userRole: string;
  action: AuditAction;
  entityType: string;
  entityId: string;
  timestamp: string;
  beforeValue: unknown;
  afterValue: unknown;
  metadata: unknown;
  user: { name: string | null; email: string };
};

type AuditListResponse = {
  items: AuditLogItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

type AuditUsersResponse = {
  users: Array<{ id: string; name: string | null; email: string }>;
};

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;
const MAX_VISIBLE_PAGES = 5;

/** Loads paginated audit log rows for the given list endpoint. */
function useAuditList(listEndpoint: string) {
  const { data, loading, error, refetch } =
    useApiQuery<AuditListResponse>(listEndpoint);

  return { data, loading, error, refetch };
}

/** Fetches admin/leader users for the audit trail user filter dropdown. */
function useAuditUsers() {
  const [users, setUsers] = useState<AuditUsersResponse["users"]>([]);
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/admin/audit/users")
      .then((r) => r.json() as Promise<AuditUsersResponse>)
      .then((d) => {
        if (!cancelled) setUsers(d.users ?? []);
      })
      .catch((err) => {
        console.error("Failed to fetch audit users:", err);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return users;
}

export function AuditTrailClient() {
  const {
    filters,
    listEndpoint,
    exportQueryString,
    setFilter,
    setPage,
    setPageSize,
    clearFilters,
  } = useAuditFilters();
  const { data, loading, error, refetch } = useAuditList(listEndpoint);
  const users = useAuditUsers();
  const { toast } = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [exportLoading, setExportLoading] = useState(false);

  const { action, entityType, userId, dateFrom, dateTo, page, pageSize } = filters;
  const selectedRecordTypeLabel = entityType
    ? formatEntityTypeLabel(entityType)
    : "All record types";

  const handleExport = useCallback(
    async (format: "csv" | "xlsx") => {
      const params = new URLSearchParams(exportQueryString);
      params.set("format", format);
      setExportLoading(true);
      try {
        const url = `/api/admin/audit/export?${params.toString()}`;
        const res = await fetchApi(url);
        // Throws an ApiError for a failed export; a success is a file, not JSON.
        if (!res.ok) await parseApiResponse(res);
        const blob = await res.blob();
        const disposition = res.headers.get("Content-Disposition");
        const match = disposition?.match(/filename="?([^";]+)"?/);
        const filename = match?.[1] ?? `audit-export.${format === "csv" ? "csv" : "xlsx"}`;
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        URL.revokeObjectURL(a.href);
      } catch (err) {
        console.error("Audit export failed:", err);
        toast({
          title: "Export failed",
          description: readableErrorMessage(err),
          variant: "destructive",
        });
      } finally {
        setExportLoading(false);
      }
    },
    [exportQueryString, toast],
  );

  const userItems = useMemo(
    () =>
      users.map((u) => ({
        value: u.id,
        label: u.name?.trim() ? `${u.name} (${u.email})` : u.email,
      })),
    [users],
  );

  const hasLoaded = data != null;
  const showInitialLoading = !hasLoaded && !error;
  const refreshing = loading && hasLoaded;

  const displayPage = refreshing ? (data?.page ?? page) : page;
  const displayPageSize = refreshing ? (data?.pageSize ?? pageSize) : pageSize;
  const displayTotal = data?.total ?? 0;
  const displayTotalPages = data?.totalPages ?? 1;
  const items = data?.items ?? [];
  const start =
    displayTotal === 0 ? 0 : (displayPage - 1) * displayPageSize + 1;
  const end = Math.min(displayPage * displayPageSize, displayTotal);

  const getPageNumbers = useCallback(() => {
    if (displayTotalPages <= MAX_VISIBLE_PAGES) {
      return Array.from({ length: displayTotalPages }, (_, i) => i + 1);
    }
    const pageStart = Math.max(1, displayPage - 2);
    const pageEnd = Math.min(displayTotalPages, pageStart + MAX_VISIBLE_PAGES - 1);
    const from = Math.max(1, pageEnd - MAX_VISIBLE_PAGES + 1);
    return Array.from({ length: pageEnd - from + 1 }, (_, i) => from + i);
  }, [displayPage, displayTotalPages]);

  if (error) {
    return (
      <div className="rounded-md border border-destructive/50 bg-destructive/10 p-4">
        <p className="text-destructive">{error}</p>
        <Button
          variant="outline"
          size="sm"
          className="mt-2"
          onClick={() => void refetch().catch(() => undefined)}
        >
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:flex-wrap">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[160px]">
            <Label className="text-xs">Action</Label>
            <Select
              value={action || "all"}
              onValueChange={(v) =>
                setFilter("action", v === "all" ? "" : toAuditAction(v))
              }
            >
              <SelectTrigger>
                <SelectValue placeholder="All actions" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All actions</SelectItem>
                {(Object.entries(AUDIT_ACTION_LABELS) as [AuditAction, string][]).map(
                  ([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ),
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-[160px]">
            <Label className="text-xs">Record type</Label>
            <Select
              value={entityType || "all"}
              onValueChange={(v) => setFilter("entityType", v === "all" ? "" : v)}
            >
              <SelectTrigger>
                <SelectValue placeholder="All record types">
                  {selectedRecordTypeLabel}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All record types</SelectItem>
                {AUDIT_ENTITY_TYPE_OPTIONS.map((option) => (
                  <SelectItem
                    key={option.value}
                    value={option.value}
                    textValue={option.label}
                    className="items-start py-2"
                  >
                    <div className="flex flex-col gap-0.5">
                      <span>{option.label}</span>
                      <span className="text-xs font-normal text-muted-foreground">
                        {option.description}
                      </span>
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex w-full flex-col gap-1 sm:w-64">
            <Label className="text-xs">User</Label>
            <ComboboxDropdown
              items={userItems}
              initialValue={userId}
              displayLabel="All users"
              clearLabel="Clear user"
              onSelect={(v) => setFilter("userId", v)}
            />
          </div>
          <div className="flex items-end gap-2">
            <div>
              <Label className="text-xs">From</Label>
              <Input
                type="date"
                value={dateFrom}
                onChange={(e) => setFilter("dateFrom", e.target.value)}
                className="w-[140px]"
              />
            </div>
            <div>
              <Label className="text-xs">To</Label>
              <Input
                type="date"
                value={dateTo}
                onChange={(e) => setFilter("dateTo", e.target.value)}
                className="w-[140px]"
              />
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={clearFilters}>
            Clear filters
          </Button>
        </div>
        <div className="flex items-center gap-2 md:ml-auto">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" disabled={exportLoading}>
                <Download className="mr-1 h-4 w-4" />
                {exportLoading ? "Exporting…" : "Export"}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => void handleExport("csv")}>
                CSV
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void handleExport("xlsx")}>
                XLSX
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="rounded-md border">
        {showInitialLoading ? (
          <div className="flex items-center justify-center py-12 text-muted-foreground">
            Loading…
          </div>
        ) : hasLoaded && items.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground">
            No audit entries match your filters.
          </div>
        ) : (
          <>
            {refreshing ? (
              <div className="px-4 py-2 text-right text-sm text-muted-foreground">
                Refreshing…
              </div>
            ) : null}
            <Table className={refreshing ? "opacity-60" : undefined}>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[220px]">Timestamp</TableHead>
                  <TableHead className="w-[150px]">User</TableHead>
                  <TableHead className="w-[150px]">Action</TableHead>
                  <TableHead className="w-[120px]">Record type</TableHead>
                  <TableHead>Summary</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((row) => {
                  const summary = buildSummary({
                    action: row.action,
                    entityType: row.entityType,
                    entityId: row.entityId,
                    beforeValue: row.beforeValue as Record<string, unknown> | null,
                    afterValue: row.afterValue as Record<string, unknown> | null,
                    metadata: row.metadata as Record<string, unknown> | null,
                  });
                  return (
                    <TableRow
                      key={row.id}
                      className="cursor-pointer"
                      onClick={() => setSelectedId(row.id)}
                    >
                      <TableCell className="w-[220px] text-muted-foreground">
                        {formatInstantDateTime(row.timestamp)}
                      </TableCell>
                      <TableCell className="w-[150px]" title={row.user.email}>
                        {row.user.name ?? row.user.email}
                      </TableCell>
                      <TableCell className="w-[150px]">
                        {AUDIT_ACTION_LABELS[row.action] ?? row.action}
                      </TableCell>
                      <TableCell className="w-[120px]">
                        {formatEntityTypeLabel(row.entityType)}
                      </TableCell>
                      <TableCell className="min-w-0">{summary}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2">
              <p className="text-sm text-muted-foreground">
                Showing {start}–{end} of {displayTotal} entries
              </p>
              <div className="flex items-center gap-2">
                <Select
                  value={String(pageSize)}
                  onValueChange={(v) => setPageSize(Number(v))}
                >
                  <SelectTrigger className="w-[70px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAGE_SIZE_OPTIONS.map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-8"
                    disabled={displayPage <= 1}
                    onClick={() => setPage(1)}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  {getPageNumbers().map((n) => (
                    <Button
                      key={n}
                      variant={displayPage === n ? "default" : "outline"}
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => setPage(n)}
                    >
                      {n}
                    </Button>
                  ))}
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-8"
                    disabled={displayPage >= displayTotalPages}
                    onClick={() => setPage(displayTotalPages)}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      <AuditDetailDrawer
        entryId={selectedId}
        open={!!selectedId}
        onClose={() => setSelectedId(null)}
      />
    </div>
  );
}
