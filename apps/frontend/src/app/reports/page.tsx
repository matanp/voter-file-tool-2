import React from "react";
import PageSignInRequired from "~/components/ui/PageSignInRequired";
import { getAuthenticatedPageAccess } from "~/lib/getAdminPageAccess";
import { PageContainer } from "~/components/layout/PageContainer";
import { ReportsHub } from "~/components/reports/ReportsHub";
import { ProtoHub } from "~/components/reports/prototype/ProtoHub";
import { loadReportsHub } from "~/lib/reportsHub";
import { reportsHubQuerySchema } from "~/lib/validations/reports";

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

  // PROTOTYPE - throwaway: made-up data, see ProtoHub.
  if (process.env.NODE_ENV !== "production" && (await searchParams).proto) {
    return (
      <PageContainer>
        <ProtoHub />
      </PageContainer>
    );
  }

  // Every field falls back to a default, so this never throws.
  const query = reportsHubQuerySchema.parse(await searchParams);
  const initial = await loadReportsHub(access.userId, query);

  return (
    <PageContainer>
      <ReportsHub initial={initial} requested={query} />
    </PageContainer>
  );
}
