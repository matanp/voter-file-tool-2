"use client";
import React, { useContext } from "react";
import Link from "next/link";
import { PrivilegeLevel } from "@prisma/client";

import { PageHeader } from "~/components/layout/PageHeader";
import { GenerateReportDrawer } from "~/components/reports/GenerateReportDrawer";
import { NewReportMenu } from "~/components/reports/NewReportMenu";
import type { ReportScopeDefault } from "~/components/reports/ScopedReportForm";
import { MEETING_MATERIALS } from "~/components/reports/scopeReportUiRegistry";
import { useReportDrawer } from "~/components/reports/useReportDrawer";
import { Button } from "~/components/ui/button";
import { ToastAction } from "~/components/ui/toast";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { hasPrivilegeFor } from "~/lib/utils";
import type { RosterSummary } from "~/lib/validations/committee";

export type CommitteeWorkspaceHeaderProps = {
  /** Active term label, e.g. "2024–2026". */
  termLabel: string;
  /** Scope-wide totals; null until the grid's first page arrives. */
  summary: RosterSummary | null;
  /** The town and LD on screen: the report form starts on them. */
  reportScope?: ReportScopeDefault | null;
  /** False when the user's whole scope has no committees, so nothing to print. */
  hasCommittees?: boolean;
};

/**
 * Page title, scope-wide counts, and shortcuts: for Admins, pending reviews and
 * every report type; for Leaders, the reports they print for a meeting. The
 * shortcuts are client visibility only, so they follow `actingPrivilege` (see
 * skills/auth-check-patterns); the server enforces real privilege.
 */
export function CommitteeWorkspaceHeader({
  termLabel,
  summary,
  reportScope = null,
  hasCommittees = true,
}: CommitteeWorkspaceHeaderProps) {
  const { actingPrivilege } = useContext(GlobalContext);
  const showAdminControls = hasPrivilegeFor(
    actingPrivilege,
    PrivilegeLevel.Admin,
  );
  const showMeetingMaterials =
    !showAdminControls &&
    hasCommittees &&
    hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Leader);
  const drawer = useReportDrawer();

  return (
    <>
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
          (showAdminControls || showMeetingMaterials) && (
            <>
              {showAdminControls && (
                <Button asChild size="sm" className="h-8" variant="outline">
                  <Link href="/committees/requests">Review pending</Link>
                </Button>
              )}
              <NewReportMenu
                variant="outline"
                types={showAdminControls ? undefined : MEETING_MATERIALS}
                onPick={(type, returnFocusTo) =>
                  drawer.open(type, { scope: reportScope, returnFocusTo })
                }
              >
                {showAdminControls ? "Generate report" : "Meeting materials"}
              </NewReportMenu>
            </>
          )
        }
      />
      <GenerateReportDrawer
        request={drawer.request}
        onClose={drawer.close}
        queuedAction={
          <ToastAction asChild altText="Find it on the Reports page">
            <Link href="/reports">View in Reports</Link>
          </ToastAction>
        }
      />
    </>
  );
}
