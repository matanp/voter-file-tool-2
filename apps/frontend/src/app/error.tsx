// GLOBAL ERROR FALLBACK, NOT THE /ERROR PAGE
"use client";

import * as Sentry from "@sentry/nextjs";
import posthog from "posthog-js";
import { useEffect } from "react";
import { ErrorPanel } from "~/components/ui/ErrorPanel";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
    posthog.captureException(error, { boundary: "app/error" });
    console.error(error);
  }, [error]);

  return <ErrorPanel digest={error.digest} onRetry={reset} />;
}
