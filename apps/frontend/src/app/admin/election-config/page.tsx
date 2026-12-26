import React from "react";
import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import { getAdminPageAccess } from "~/lib/getAdminPageAccess";
import { toElectionDay } from "~/lib/electionDateUtils";
import prisma from "~/lib/prisma";
import { ElectionConfigTab } from "./ElectionConfigTab";

export const dynamic = "force-dynamic";

const ElectionConfigPage = async () => {
  const access = await getAdminPageAccess();
  if (!access.ok) {
    return <AdminPageAccessDenied />;
  }

  // Postgres returns rows in no set order, and an updated row tends to move to
  // the end, so ticking "Primary" would reshuffle the list on the next load.
  const electionDates = await prisma.electionDate.findMany({
    orderBy: { date: "asc" },
  });
  const officeNames = await prisma.officeName.findMany();

  return (
    <div className="w-full p-6">
      <h1 className="primary-header mb-6">Election Config</h1>
      <ElectionConfigTab
        electionDates={electionDates.map(toElectionDay)}
        officeNames={officeNames}
      />
    </div>
  );
};

export default ElectionConfigPage;
