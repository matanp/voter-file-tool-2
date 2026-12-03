"use client";

import * as Sentry from "@sentry/nextjs";
import Link from "next/link";
import { useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle } from "lucide-react";

import { Button } from "~/components/ui/button";
import { StatusPanel } from "~/components/ui/status-panel";

/**
 * Auth.js sends sign-in failures here (`pages.error` in auth.ts) with an error code
 * in `?error=`. Users see a sentence per code, never the code itself.
 */
function messageFor(code: string | null | undefined): string {
  switch (code) {
    case "Configuration":
    case "AccessDenied":
      return "Sign-in could not be completed. If you were accepting an invitation, try again or contact an administrator.";
    case "Verification":
      return "That sign-in link has expired or has already been used. Sign in again to get a new one.";
    default:
      return "Sign-in could not be completed. Try again, and if it keeps happening, contact an administrator.";
  }
}

function ErrorPage() {
  const searchParams = useSearchParams();
  const error = searchParams?.get("error");

  useEffect(() => {
    Sentry.captureException(error);
    console.error("Global error:", error);
  }, [error]);

  return (
    <StatusPanel
      icon={AlertTriangle}
      tone="danger"
      title="Sign-in didn't work"
      action={
        <Button variant="outline" asChild>
          <Link href="/">Go to home</Link>
        </Button>
      }
    >
      {messageFor(error)}
    </StatusPanel>
  );
}

export default function ErrorPageWrapper() {
  return (
    <Suspense fallback={null}>
      <ErrorPage />
    </Suspense>
  );
}
