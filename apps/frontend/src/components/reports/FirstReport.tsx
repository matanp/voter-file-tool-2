"use client";

import type * as React from "react";
import { useContext } from "react";
import { FileText, Plus } from "lucide-react";
import type { ScopeReportType } from "@voter-file-tool/shared-validators";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { StatusPanel } from "~/components/ui/status-panel";
import { hasPrivilegeFor } from "~/lib/utils";
import { NewReportMenu } from "./NewReportMenu";
import {
  SCOPE_REPORT_UI,
  SCOPE_REPORT_UI_ORDER,
} from "./scopeReportUiRegistry";

const CARD_LIMIT = 4;

/**
 * /reports before there's anything to list: the first few report types the
 * acting privilege may start, and New report for the rest. Both open the
 * report drawer; the server enforces real access on submit
 * (skills/auth-check-patterns).
 */
export function FirstReport({
  onPick,
  triggerRef,
}: {
  /** Gets the card or New report button, the place to return focus to. */
  onPick: (type: ScopeReportType, trigger: HTMLButtonElement | null) => void;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  const { actingPrivilege } = useContext(GlobalContext);
  const types = SCOPE_REPORT_UI_ORDER.filter((type) =>
    hasPrivilegeFor(actingPrivilege, SCOPE_REPORT_UI[type].minPrivilege),
  ).slice(0, CARD_LIMIT);

  if (types.length === 0) {
    return (
      <StatusPanel size="section" icon={FileText} title="No reports yet">
        Reports an Admin makes public show up here.
      </StatusPanel>
    );
  }
  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h2 className="text-center text-base font-semibold">
        Make your first report
      </h2>
      <p className="mt-1 text-center text-sm text-muted-foreground">
        Pick one to start. It shows up here while it generates.
      </p>
      <ul aria-label="Report types" className="mt-4 grid gap-2 sm:grid-cols-2">
        {types.map((type) => (
          <li key={type}>
            <button
              type="button"
              onClick={(event) => onPick(type, event.currentTarget)}
              className="block h-full w-full rounded-md border p-3 text-left hover:bg-slate-50"
            >
              <span className="block text-sm font-medium">
                {SCOPE_REPORT_UI[type].gridTitle}
              </span>
              <span className="block text-xs text-muted-foreground">
                {SCOPE_REPORT_UI[type].gridDescription}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex justify-center">
        <NewReportMenu fullPageLinks triggerRef={triggerRef} onPick={onPick}>
          <Plus className="mr-1 h-4 w-4" aria-hidden />
          New report
        </NewReportMenu>
      </div>
    </div>
  );
}
