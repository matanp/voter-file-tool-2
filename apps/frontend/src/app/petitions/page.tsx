import React from "react";
import { PrivilegeLevel } from "@prisma/client";

import prisma from "~/lib/prisma";
import GeneratePetitionForm from "./GeneratePetitionForm";
import PageSignInRequired from "~/components/ui/PageSignInRequired";
import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import { getAuthenticatedPageAccess } from "~/lib/getAdminPageAccess";
import { hasPrivilegeFor } from "~/lib/utils";
import { VoterDataNotLoaded } from "~/components/ui/VoterDataNotLoaded";
import { toElectionDay, upcomingPrimaries } from "~/lib/electionDateUtils";

export const dynamic = "force-dynamic";

const PetitionsPage: React.FC = async () => {
  const access = await getAuthenticatedPageAccess();
  if (!access.ok) {
    return <PageSignInRequired />;
  }

  // Petition generation is Admin-only (leader-petition-visibility/01), and
  // /api/generateReport rejects designatedPetition below Admin. Gate the page to match.
  if (!hasPrivilegeFor(access.privilegeLevel, PrivilegeLevel.Admin)) {
    return <AdminPageAccessDenied />;
  }

  const dropdownLists = await prisma.dropdownLists.findFirst({});
  // Filtered here, not in the client form, so the server's clock decides
  // what "today" is, as it does when /api/generateReport checks the date.
  const electionDates = upcomingPrimaries(
    (await prisma.electionDate.findMany({ where: { isPrimary: true } })).map(
      toElectionDay,
    ),
  );
  const officeNames = await prisma.officeName.findMany();

  if (!dropdownLists) {
    return <VoterDataNotLoaded showImportLink />;
  }

  return (
    <div className="w-full p-4">
      <GeneratePetitionForm
        parties={dropdownLists.party.filter((p) => p !== "BLK" && p !== "OTH")}
        electionDates={electionDates}
        officeNames={officeNames}
      />
    </div>
  );
};

export default PetitionsPage;
