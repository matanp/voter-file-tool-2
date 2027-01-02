import React from "react";
import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import { getAdminPageAccess } from "~/lib/getAdminPageAccess";
import prisma from "~/lib/prisma";
import { instantYear } from "~/lib/dateUtils";
import { getMostRecentImportVersion } from "@voter-file-tool/shared-prisma";
import {
  databaseCountyCode,
  layoutsForCounty,
} from "@voter-file-tool/shared-validators";
import { VoterImport } from "./VoterImport";

const VoterImportPage = async () => {
  const access = await getAdminPageAccess();
  if (!access.ok) {
    return <AdminPageAccessDenied />;
  }

  const latestImport = await getMostRecentImportVersion(prisma);

  return (
    <div className="w-full p-6">
      <h1 className="primary-header mb-6">Voter Import</h1>
      <VoterImport
        layouts={layoutsForCounty(databaseCountyCode())}
        latestImport={latestImport}
        currentYear={instantYear(new Date())}
      />
    </div>
  );
};

export default VoterImportPage;
