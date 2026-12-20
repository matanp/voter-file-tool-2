import React, { Suspense } from "react";

import prisma from "~/lib/prisma";
import { PrivilegeLevel } from "@prisma/client";
import { getServerSession } from "~/lib/serverSession";
import { singleCommitteeScope, type CommitteeScope } from "./committeeScope";
import {
  getActiveTerm,
  getUserJurisdictions,
  committeeMatchesJurisdictions,
} from "~/app/api/lib/committeeValidation";
import { CommitteeWorkspace } from "./workspace/CommitteeWorkspace";
import { CommitteeWorkspaceSkeleton } from "./workspace/CommitteeWorkspaceSkeleton";

export const dynamic = "force-dynamic";

const CommitteeLists = async () => {
  const permissions = await getServerSession();

  const activeTerm = await getActiveTerm();
  const activeTermId = activeTerm.id;

  let committeeLists: CommitteeScope[] = await prisma.committeeList.findMany({
    where: { termId: activeTermId },
    select: { cityTown: true, legDistrict: true },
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

  // Leaders assigned a single city/LD scope start with it applied. Derived from
  // the filtered lists (not the jurisdiction rows) so a null-LD jurisdiction over
  // a multi-LD city starts unfiltered.
  const initialScope =
    privilegeLevel === PrivilegeLevel.Leader
      ? singleCommitteeScope(committeeLists)
      : null;

  return (
    <Suspense fallback={<CommitteeWorkspaceSkeleton />}>
      <CommitteeWorkspace
        termLabel={activeTerm.label}
        initialScope={initialScope}
      />
    </Suspense>
  );
};

export default CommitteeLists;
