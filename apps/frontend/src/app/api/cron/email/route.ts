import { type NextRequest, NextResponse } from "next/server";
import { withBackendCheck } from "~/app/api/lib/withPrivilege";
import { mailer } from "~/lib/appMailer";
import { cronVerifier } from "./cronVerifier";

/** Seconds. */
export const maxDuration = 300;

/** Kept back so the reply goes out before Vercel stops the function. */
const MARGIN_MS = 30_000;

async function emailCronHandler(_req: NextRequest) {
  const result = await mailer.sweep(
    Date.now() + maxDuration * 1000 - MARGIN_MS,
  );
  return NextResponse.json(result);
}

export const GET = withBackendCheck(cronVerifier, emailCronHandler);
