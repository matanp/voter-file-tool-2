"use client";
import React from "react";

import { cn } from "~/lib/utils";
import type { WorkspaceView } from "../workspaceUrlState";

export const VIEW_SWITCH_ID = "committee-view-switch";

export function ViewSwitch({
  view,
  mapLabel,
  onChange,
}: {
  view: WorkspaceView;
  /** "Summary" where no map is drawn. */
  mapLabel: "Map" | "Summary";
  onChange: (view: WorkspaceView) => void;
}) {
  const options = [
    ["list", "List"],
    ["map", mapLabel],
  ] as const;
  return (
    <div
      id={VIEW_SWITCH_ID}
      role="group"
      aria-label="View"
      className="flex gap-1 border-b px-3 py-2"
    >
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={view === key}
          onClick={() => onChange(key)}
          className={cn(
            "rounded-md border px-3 py-1 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600",
            view === key
              ? "border-slate-900 bg-slate-900 text-white"
              : "text-slate-600 hover:bg-slate-50",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
