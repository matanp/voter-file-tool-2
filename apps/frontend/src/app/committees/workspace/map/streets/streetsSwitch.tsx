"use client";
import React, { useContext, useEffect, useId, useState } from "react";
import { PrivilegeLevel } from "@prisma/client";

import { GlobalContext } from "~/components/providers/GlobalContext";
import { Switch } from "~/components/ui/switch";
import { hasPrivilegeFor } from "~/lib/utils";

export const STREETS_STORAGE_KEY = "committeeMap.streets";

function readStored(): boolean {
  try {
    return window.localStorage.getItem(STREETS_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

export type StreetsSwitchState = {
  on: boolean;
  setOn: (on: boolean) => void;
};

/**
 * Whether the map is drawn with streets. Null, so there is no switch, for anyone but a Developer by
 * acting privilege, and on a site that has no street files. This browser remembers the choice.
 */
export function useStreetsSwitch(): StreetsSwitchState | null {
  const { actingPrivilege } = useContext(GlobalContext);
  const [on, setOnState] = useState(false);
  // After mount, because the server can't read it.
  useEffect(() => setOnState(readStored()), []);

  if (
    !process.env.NEXT_PUBLIC_STREETS_URL ||
    !hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Developer)
  ) {
    return null;
  }
  return {
    on,
    setOn: (next) => {
      setOnState(next);
      try {
        window.localStorage.setItem(STREETS_STORAGE_KEY, next ? "on" : "off");
      } catch {
        // Storage blocked: the choice lasts until the page is left.
      }
    },
  };
}

export function StreetsSwitch({ on, setOn }: StreetsSwitchState) {
  const id = useId();
  return (
    <div className="flex items-center gap-2 border-b px-3 py-1.5 text-sm">
      <Switch id={id} checked={on} onCheckedChange={setOn} />
      <label htmlFor={id}>Show streets (prototype, Developers only)</label>
    </div>
  );
}
