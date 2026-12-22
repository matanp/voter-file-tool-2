"use client";
import { useContext, useEffect } from "react";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";

import { GlobalContext } from "~/components/providers/GlobalContext";
import {
  clearSavedRecordSearch,
  forgetHistoryArrival,
  noteHistoryArrival,
} from "~/lib/savedRecordSearch";

/**
 * Drops the saved record search on sign-out, an expired session, a change of user, and a change of
 * real or acting role. Also notes which history entry Back and Forward go to. In the root layout, so
 * it sees what happens away from Voters.
 */
export function SavedRecordSearchGuard() {
  const { data: session } = useSession();
  const { actingPrivilege } = useContext(GlobalContext);
  const userId = session?.user?.id;
  const privilegeLevel = session?.user?.privilegeLevel;

  useEffect(
    () => clearSavedRecordSearch(),
    [userId, privilegeLevel, actingPrivilege],
  );

  useEffect(() => {
    const onPopState = (event: PopStateEvent) =>
      noteHistoryArrival(event.state);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  // Voters reads the arrival when it opens. Anywhere else it's out of date, and a later visit by
  // link mustn't use it.
  const pathname = usePathname();
  useEffect(() => {
    if (pathname !== "/recordsearch") forgetHistoryArrival();
  }, [pathname]);

  return null;
}
