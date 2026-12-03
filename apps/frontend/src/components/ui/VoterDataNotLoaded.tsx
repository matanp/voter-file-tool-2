import Link from "next/link";
import { DatabaseZap } from "lucide-react";

import { Button } from "~/components/ui/button";
import { StatusPanel } from "~/components/ui/status-panel";

/**
 * Shown by pages that need the voter file's dropdown lists (parties, towns, districts)
 * before any voter file has been imported. Pass `showImportLink` only on Admin pages.
 */
export function VoterDataNotLoaded({
  showImportLink = false,
}: {
  showImportLink?: boolean;
}) {
  return (
    <StatusPanel
      icon={DatabaseZap}
      tone="warning"
      title="No voter data yet"
      action={
        showImportLink ? (
          <Button variant="outline" asChild>
            <Link href="/admin/voter-import">Go to voter import</Link>
          </Button>
        ) : undefined
      }
    >
      {showImportLink
        ? "This page needs an imported voter file. Import one to continue."
        : "This page needs an imported voter file. An Admin has to import one first."}
    </StatusPanel>
  );
}
