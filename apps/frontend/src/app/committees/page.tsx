import React, { Suspense } from "react";

import prisma from "~/lib/prisma";
import { countPendingItems } from "~/app/api/lib/pendingExitReports";
import { hasPrivilegeFor } from "~/lib/utils";
import { PrivilegeLevel } from "@prisma/client";
import { auth } from "~/auth";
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
import { CommitteesPrototype } from "./_prototype/CommitteesPrototype";
import { CommitteeWorkspace } from "./workspace/CommitteeWorkspace";
import { CommitteeWorkspaceSkeleton } from "./workspace/CommitteeWorkspaceSkeleton";

export const dynamic = "force-dynamic";

interface CommitteeListsProps {
  searchParams?: Promise<{ variant?: string }>;
}

const CommitteeLists = async ({ searchParams }: CommitteeListsProps) => {
  const permissions = await auth();

  // PROTOTYPE (ticket 01): development-only layout variants on this route,
  // rendered from mock data. Removed once the layout decision is captured.
  const { variant } = (await Promise.resolve(searchParams)) ?? {};
  if (process.env.NODE_ENV !== "production" && variant && permissions?.user) {
    return <CommitteesPrototype variant={variant} />;
  }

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

  // Committees workspace (plan §6): a server-side switch, never derived from
  // actingPrivilege. A top-level branch — the workspace does not wrap
  // CommitteeSelector. Ticket 16 makes it unconditional and deletes the flag.
  if (process.env.COMMITTEES_WORKSPACE === "1") {
    return (
      <Suspense fallback={<CommitteeWorkspaceSkeleton />}>
        <CommitteeWorkspace
          termLabel={activeTerm.label}
          initialScope={initialScope}
        />
      </Suspense>
    );
  }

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
