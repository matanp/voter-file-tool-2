"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle } from "lucide-react";

import { GoHomeButton, StatusPanel } from "~/components/ui/status-panel";

/**
 * Auth.js sends sign-in failures here (`pages.error` in auth.ts) with an error code
 * in `?error=`, and the signIn callback there sends `PrivilegeSyncFailed`,
 * `SignedInAsSomeoneElse` and `GoogleEmailNotVerified`. Users see a sentence per code, never the code itself.
 */
function messageFor(code: string | null | undefined): string {
  switch (code) {
    case "Configuration":
    case "AccessDenied":
      return "Sign-in could not be completed. If you were accepting an invitation, try again or contact an administrator.";
    case "PrivilegeSyncFailed":
      return "We couldn't check your access level, so you haven't been signed in. This is usually temporary. Try again in a few minutes, and if it keeps happening, contact an administrator.";
    case "SignedInAsSomeoneElse":
      return "Someone else is already signed in to this site in this browser. Go to the home page and sign them out, then sign in with your own account. If you were accepting an invitation, open its link again after signing them out.";
    case "GoogleEmailNotVerified":
      return "Google says this email address hasn't been verified. Verify it with Google, then try again.";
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
        <GoHomeButton />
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
