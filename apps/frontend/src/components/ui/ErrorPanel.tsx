"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";

import { Button } from "~/components/ui/button";
import { StatusPanel } from "~/components/ui/status-panel";

/**
 * What an error boundary shows. It never shows the error's message, which can carry
 * stack details or database text; the digest lets an Admin find the logged error.
 */
export function ErrorPanel({
  digest,
  onRetry,
}: {
  digest?: string;
  onRetry: () => void;
}) {
  return (
    <StatusPanel
      icon={AlertTriangle}
      tone="danger"
      title="Something went wrong"
      role="alert"
      action={
        <>
          <Button onClick={onRetry}>Try again</Button>
          <Button variant="outline" asChild>
            <Link href="/">Go to home</Link>
          </Button>
        </>
      }
    >
      <p>
        This page hit an unexpected error. Try again, and if it keeps
        happening, let an Admin know.
      </p>
      {digest && (
        <p className="mt-3 text-xs">
          Reference: <span className="font-mono">{digest}</span>
        </p>
      )}
    </StatusPanel>
  );
}
