import React from "react";
import { PageAccessDenied } from "~/components/ui/PageAccessDenied";
import { PageContainer } from "~/components/layout/PageContainer";
import { PageHeader } from "~/components/layout/PageHeader";
import { ScopedReportForm } from "~/components/reports/ScopedReportForm";
import {
  SCOPE_REPORT_UI,
  type ScopeReportUiDefinition,
} from "~/components/reports/scopeReportUiRegistry";
import type { ScopeReportType } from "@voter-file-tool/shared-validators";
import type { ScopedReportPageData } from "~/lib/loadScopedReportPageData";

interface ScopedReportPageShellProps {
  type: ScopeReportType;
  pageData: ScopedReportPageData;
}

export function ScopedReportPageShell({
  type,
  pageData,
}: ScopedReportPageShellProps) {
  const ui: ScopeReportUiDefinition = SCOPE_REPORT_UI[type];

  if (!pageData.canAccessPage) {
    return (
      <PageAccessDenied />
    );
  }

  return (
    <PageContainer>
      <PageHeader title={ui.title} description={ui.pageDescription} />
      <ScopedReportForm
        type={type}
        committeeLists={pageData.committeeLists}
        leaderAssignments={pageData.leaderAssignments}
        userPrivilegeLevel={pageData.privilegeLevel}
      />
    </PageContainer>
  );
}
