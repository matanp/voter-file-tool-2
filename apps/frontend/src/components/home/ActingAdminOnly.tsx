"use client";

import { useContext } from "react";
import { PrivilegeLevel } from "@prisma/client";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { hasPrivilegeFor } from "~/lib/utils";

/**
 * Shows its children only while the acting privilege is Admin or higher, so a
 * Developer acting as a Leader loses the Admin shortcuts. Presentation only:
 * the server has already decided, from the actual privilege, what to load.
 */
export function ActingAdminOnly({
  children,
  fallback = null,
}: {
  children: React.ReactNode;
  /** Shown instead below Admin. */
  fallback?: React.ReactNode;
}) {
  const { actingPrivilege } = useContext(GlobalContext);
  if (!hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Admin)) {
    return <>{fallback}</>;
  }
  return <>{children}</>;
}
