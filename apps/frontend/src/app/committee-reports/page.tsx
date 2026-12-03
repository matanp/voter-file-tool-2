import React from "react";
import { auth } from "~/auth";
import { hasPrivilegeFor } from "~/lib/utils";
import { PrivilegeLevel } from "@prisma/client";
import { XLSXConfigForm } from "./XLSXConfigForm";
import { PageAccessDenied } from "~/components/ui/PageAccessDenied";
import { PageContainer } from "~/components/layout/PageContainer";
import { PageHeader } from "~/components/layout/PageHeader";

const XLSXConfigPage = async () => {
  const permissions = await auth();

  const isAdminUser = hasPrivilegeFor(
    permissions?.user?.privilegeLevel ?? PrivilegeLevel.ReadAccess,
    PrivilegeLevel.Admin,
  );

  if (!isAdminUser) {
    return (
      <PageAccessDenied />
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Committee Reports"
        description="Generate and configure committee reports in PDF or XLSX format with customizable field selection and formatting options."
      />
      <XLSXConfigForm />
    </PageContainer>
  );
};

export default XLSXConfigPage;
