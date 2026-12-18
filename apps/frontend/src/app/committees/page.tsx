import React, { Suspense } from "react";

import prisma from "~/lib/prisma";
import { countPendingItems } from "~/app/api/lib/pendingExitReports";
import { hasPrivilegeFor } from "~/lib/utils";
import { PrivilegeLevel } from "@prisma/client";
import { getServerSession } from "~/lib/serverSession";
import { Button } from "~/components/ui/button";
import Link from "next/link";
import CommitteeSelector from "./CommitteeSelector";
import {
  committeeSelectorListSelect,
  singleCommitteeScope,
  type CommitteeSelectorList,
} from "./committeeScope";
import { GenerateCommitteeReportButton } from "./GenerateCommitteeReportButton";
import {
  getActiveTerm,
  getUserJurisdictions,
  committeeMatchesJurisdictions,
} from "~/app/api/lib/committeeValidation";
import { CommitteeWorkspace } from "./workspace/CommitteeWorkspace";
import { CommitteeWorkspaceSkeleton } from "./workspace/CommitteeWorkspaceSkeleton";
import { loadWorkspaceSeed } from "./workspace/loadWorkspaceSeed";
import { parseWorkspaceUrlState } from "./workspace/workspaceUrlState";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The committees workspace with its first view's data: waits for the grid, and
 * streams the first committee's detail after it.
 */
const SeededCommitteeWorkspace = async ({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) => {
  const [session, activeTerm, params] = await Promise.all([
    getServerSession(),
    getActiveTerm(),
    searchParams,
  ]);
  const seed = await loadWorkspaceSeed({
    user: session?.user,
    termId: activeTerm.id,
    url: parseWorkspaceUrlState({
      get: (name) => [params[name]].flat()[0] ?? null,
    }),
  });
  // Leaders assigned a single city/LD scope start with it applied.
  const initialScope =
    session?.user?.privilegeLevel === PrivilegeLevel.Leader && seed
      ? singleCommitteeScope(seed.grid.filters.legDistricts)
      : null;
  return (
    <CommitteeWorkspace
      termLabel={activeTerm.label}
      initialScope={initialScope}
      seed={seed}
    />
  );
};

const CommitteeLists = async ({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) => {
  // Committees workspace (plan §6): a server-side switch, never derived from
  // actingPrivilege. A top-level branch — the workspace does not wrap
  // CommitteeSelector. Ticket 16 makes it unconditional and deletes the flag.
  if (process.env.COMMITTEES_WORKSPACE === "1") {
    return (
      <Suspense fallback={<CommitteeWorkspaceSkeleton />}>
        <SeededCommitteeWorkspace searchParams={searchParams} />
      </Suspense>
    );
  }

  const permissions = await getServerSession();

  const isAdminUser = hasPrivilegeFor(
    permissions?.user?.privilegeLevel ?? PrivilegeLevel.ReadAccess,
    PrivilegeLevel.Admin,
  );

  const activeTerm = await getActiveTerm();
  const activeTermId = activeTerm.id;

  // Only include PII data for admin users; filter by active term (SRS §5.1)
  let committeeLists: CommitteeSelectorList[] =
    await prisma.committeeList.findMany({
      where: { termId: activeTermId },
      select: committeeSelectorListSelect,
    });

  // SRS 3.1 — Leaders only see committees in their assigned jurisdictions
  const privilegeLevel = permissions?.user?.privilegeLevel ?? PrivilegeLevel.ReadAccess;
  if (privilegeLevel === PrivilegeLevel.Leader && permissions?.user?.id) {
    const jurisdictions = await getUserJurisdictions(
      permissions.user.id,
      activeTermId,
      privilegeLevel,
    );
    if (Array.isArray(jurisdictions) && jurisdictions.length > 0) {
      committeeLists = committeeLists.filter((c) =>
        committeeMatchesJurisdictions(c.cityTown, c.legDistrict, jurisdictions),
      );
    } else {
      committeeLists = [];
    }
  }

  // Leaders assigned a single city/LD scope skip the selector and land on that
  // roster directly. Derived from the filtered lists (not the jurisdiction rows)
  // so a null-LD jurisdiction over a multi-LD city still shows the picker.
  const initialScope =
    privilegeLevel === PrivilegeLevel.Leader
      ? singleCommitteeScope(committeeLists)
      : null;

  const dropdownLists = await prisma.dropdownLists.findFirst({});

  // SRS 1.2 — Count SUBMITTED CommitteeMemberships (and pending Exit
  // Reports, which /committees/requests also lists) instead of CommitteeRequests
  let pendingRequestCount = 0;
  if (isAdminUser) {
    pendingRequestCount = await countPendingItems(activeTermId);
  }

  if (!committeeLists || !dropdownLists) {
    return <div>Committees not found</div>;
  }

  return (
    <div className="w-full p-4">
      {isAdminUser && (
        <div className="flex gap-4 mb-4">
          {pendingRequestCount > 0 && (
            <div className="flex gap-4 items-center pb-4">
              <h1>
                There are {pendingRequestCount} pending committee requests and
                exit reports
              </h1>
              <Link href="/committees/requests">
                <Button>View Requests</Button>
              </Link>
            </div>
          )}
          <GenerateCommitteeReportButton />
        </div>
      )}
      <CommitteeSelector
        committeeLists={committeeLists}
        initialScope={initialScope}
      />
    </div>
  );
};

export default CommitteeLists;
