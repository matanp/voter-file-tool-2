import { FileQuestion } from "lucide-react";

import { GoHomeButton, StatusPanel } from "~/components/ui/status-panel";

export const metadata = { title: "Page not found · Open Source Politics" };

export default function NotFound() {
  return (
    <StatusPanel
      icon={FileQuestion}
      title="Page not found"
      action={
        <GoHomeButton />
      }
    >
      This page doesn&apos;t exist or has moved. Check the address, or start
      from the home page.
    </StatusPanel>
  );
}
