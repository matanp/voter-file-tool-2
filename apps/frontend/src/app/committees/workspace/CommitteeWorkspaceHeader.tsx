"use client";
import React, { useContext } from "react";
import Link from "next/link";
import { PrivilegeLevel } from "@prisma/client";

import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { hasPrivilegeFor } from "~/lib/utils";
import type { RosterSummary } from "~/lib/validations/committee";

export type CommitteeWorkspaceHeaderProps = {
  /** Active term label, e.g. "2024–2026". */
  termLabel: string;
  /** Scope-wide totals; null until the grid's first page arrives. */
  summary: RosterSummary | null;
};

/**
 * Page title, scope-wide counts, and Admin-only shortcuts. The shortcuts are
 * client visibility only, so they follow `actingPrivilege` (see
 * skills/auth-check-patterns); the pages they link to enforce real privilege.
 */
export function CommitteeWorkspaceHeader({
  termLabel,
  summary,
}: CommitteeWorkspaceHeaderProps) {
  const { actingPrivilege } = useContext(GlobalContext);
  const showAdminControls = hasPrivilegeFor(
    actingPrivilege,
    PrivilegeLevel.Admin,
  );

  return (
    <PageHeader
      variant="compact"
      title="Committees"
      liveStats
      stats={[
        termLabel,
        ...(summary
          ? [
              `${summary.edCount} committees`,
              `${summary.vacant} open seats`,
              `${summary.pendingCount} pending`,
              summary.unassignedCount > 0 &&
                `${summary.unassignedCount} unassigned`,
            ]
          : []),
      ]}
      actions={
        showAdminControls && (
          <>
            <Button asChild size="sm" variant="outline">
              <Link href="/committees/requests">Review pending</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/committee-roster-reports">Generate report</Link>
            </Button>
          </>
        )
      }
    />
  );
}
