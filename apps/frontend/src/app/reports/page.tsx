import React from "react";
import PageSignInRequired from "~/components/ui/PageSignInRequired";
import { getAuthenticatedPageAccess } from "~/lib/getAdminPageAccess";
import { PageContainer } from "~/components/layout/PageContainer";
import { ReportsHub } from "~/components/reports/ReportsHub";
import {
  loadReportsHub,
  parseReportsHubFilter,
  parseReportsHubPage,
} from "~/lib/reportsHub";

export const dynamic = "force-dynamic";

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await getAuthenticatedPageAccess();
  if (!access.ok) {
    return <PageSignInRequired />;
  }

  const params = await searchParams;
  const initial = await loadReportsHub(access.userId, {
    filter: parseReportsHubFilter(params.filter),
    page: parseReportsHubPage(params.page),
  });

  return (
    <PageContainer>
      <ReportsHub initial={initial} />
    </PageContainer>
  );
}
