import Link from "next/link";
import { FileQuestion } from "lucide-react";

import { Button } from "~/components/ui/button";
import { StatusPanel } from "~/components/ui/status-panel";

export const metadata = { title: "Page not found · Open Source Politics" };

export default function NotFound() {
  return (
    <StatusPanel
      icon={FileQuestion}
      title="Page not found"
      action={
        <Button variant="outline" asChild>
          <Link href="/">Go to home</Link>
        </Button>
      }
    >
      This page doesn&apos;t exist or has moved. Check the address, or start
      from the home page.
    </StatusPanel>
  );
}
