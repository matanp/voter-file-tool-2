"use client";
import React, { useContext } from "react";
import { PrivilegeLevel } from "@prisma/client";
import { Users } from "lucide-react";

import { GlobalContext } from "~/components/providers/GlobalContext";
import { hasPrivilegeFor } from "~/lib/utils";
import { StatusPanel } from "~/components/ui/status-panel";

export type CommitteeEmptyScopeProps = {
  termLabel: string;
  /** `section` for a smaller panel inside another page, such as home. Default `page`. */
  size?: "page" | "section";
};

/**
 * Shown in place of the split pane when the caller's whole scope has no
 * committees: an empty term (Admin) or a Leader with no jurisdiction in the
 * active term. The server already decided the scope; the wording follows
 * `actingPrivilege` like any other client-only presentation.
 */
export function CommitteeEmptyScope({
  termLabel,
  size = "page",
}: CommitteeEmptyScopeProps) {
  const { actingPrivilege } = useContext(GlobalContext);
  const countywide = hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Admin);

  return (
    <StatusPanel
      icon={Users}
      size={size}
      title="No committees to show"
      headingLevel="h2"
      role="status"
      className="m-auto"
    >
      {countywide
        ? `The ${termLabel} term has no committees yet.`
        : `You have no committees assigned for the ${termLabel} term. An Admin can assign you a jurisdiction.`}
    </StatusPanel>
  );
}
