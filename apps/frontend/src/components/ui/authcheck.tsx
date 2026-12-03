"use client";

import { useContext } from "react";
import { useSession } from "next-auth/react";
import PageSignInRequired from "./PageSignInRequired";
import { PageAccessDenied } from "./PageAccessDenied";
import { PageSkeleton } from "./page-skeleton";
import { PrivilegeLevel } from "@prisma/client";
import { hasPrivilegeFor } from "~/lib/utils";
import { GlobalContext } from "~/components/providers/GlobalContext";

/** Client-only gate on acting privilege (Developer role simulation). Not authorization — use `getAdminPageAccess` / `getAuthenticatedPageAccess` in Server Components before fetching data. */
export default function AuthCheck({
  children,
  privilegeLevel,
}: {
  children: React.ReactNode;
  privilegeLevel?: PrivilegeLevel;
}) {
  const { status } = useSession();
  const { actingPrivilege } = useContext(GlobalContext);

  if (status === "authenticated") {
    if (privilegeLevel && !hasPrivilegeFor(actingPrivilege, privilegeLevel)) {
      return privilegeLevel === PrivilegeLevel.Admin ? (
        <PageAccessDenied>
          This page is for Admins. If you think you should have access, ask an
          Admin.
        </PageAccessDenied>
      ) : (
        <PageAccessDenied />
      );
    }

    return children;
  } else if (status === "loading") {
    return <PageSkeleton />;
  } else {
    return <PageSignInRequired />;
  }
}
