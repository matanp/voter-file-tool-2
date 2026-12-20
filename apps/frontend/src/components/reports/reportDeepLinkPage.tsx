import { redirect } from "next/navigation";
import { PrivilegeLevel } from "@prisma/client";
import type { ScopeReportType } from "@voter-file-tool/shared-validators";
import { PageAccessDenied } from "~/components/ui/PageAccessDenied";
import { getAuthenticatedPageAccess } from "~/lib/getAdminPageAccess";
import { hasPrivilegeFor } from "~/lib/utils";
import { reportDrawerHref } from "./reportDrawerUrl";

/**
 * A scoped report's own URL: opens the Generate report drawer on /reports.
 * Set `minPagePrivilege` per page rather than from the UI registry's
 * display-only `minPrivilege`. Signed-out visitors go on to /reports, which
 * asks them to sign in and then opens the drawer.
 */
export function reportDeepLinkPage(
  type: ScopeReportType,
  minPagePrivilege:
    | typeof PrivilegeLevel.Leader
    | typeof PrivilegeLevel.Admin = PrivilegeLevel.Leader,
) {
  return async function ReportDeepLinkPage({
    searchParams,
  }: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
  }) {
    const access = await getAuthenticatedPageAccess();
    if (
      access.ok &&
      !hasPrivilegeFor(access.privilegeLevel, minPagePrivilege)
    ) {
      return <PageAccessDenied />;
    }
    redirect(reportDrawerHref(type, await searchParams));
  };
}
