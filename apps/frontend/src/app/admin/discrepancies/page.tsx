import React from "react";
import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import { getAdminPageAccess } from "~/lib/getAdminPageAccess";
import { CommitteeUploadDiscrepancies } from "./CommitteeUploadDiscrepancies";

export const dynamic = "force-dynamic";

const DiscrepanciesPage = async () => {
  const access = await getAdminPageAccess();
  if (!access.ok) {
    return <AdminPageAccessDenied />;
  }

  return <CommitteeUploadDiscrepancies />;
};

export default DiscrepanciesPage;
