"use client";
import { useContext, useEffect } from "react";
import { useSession } from "next-auth/react";

import { GlobalContext } from "~/components/providers/GlobalContext";
import { clearSavedRecordSearch } from "~/lib/savedRecordSearch";

/**
 * Drops the saved record search on sign-out, an expired session, a change of user, and a change of
 * real or acting role. In the root layout, so it also sees changes made away from Voters.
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

  return null;
}
