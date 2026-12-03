import Link from "next/link";
import { Lock } from "lucide-react";

import { Button } from "~/components/ui/button";
import { StatusPanel } from "~/components/ui/status-panel";

/** The body for pages only Admins can open. */
export const ADMIN_ONLY_MESSAGE =
  "This page is for Admins. If you think you should have access, ask an Admin.";

/**
 * Shown in place of a page the viewer's role can't open. Presentation only: the caller
 * decides access (server pages on the session privilege, `AuthCheck` on acting privilege).
 */
export function PageAccessDenied({
  children = "If you think you should have access, ask an Admin.",
  action = (
    <Button variant="outline" asChild>
      <Link href="/">Go to home</Link>
    </Button>
  ),
}: {
  children?: React.ReactNode;
  /** The way out; defaults to the home page. */
  action?: React.ReactNode;
}) {
  return (
    <StatusPanel
      icon={Lock}
      title="You don't have access to this page"
      action={action}
    >
      {children}
    </StatusPanel>
  );
}
