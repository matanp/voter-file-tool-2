import { createHash, timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";
import { BackendAuthError } from "~/app/api/lib/withPrivilege";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Vercel sends `CRON_SECRET` as a bearer token with every cron request. */
export function cronVerifier(req: NextRequest): void {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("CRON_SECRET isn't set");
  const header = req.headers.get("authorization") ?? "";
  // Hashed because timingSafeEqual needs inputs of equal length.
  if (!timingSafeEqual(digest(header), digest(`Bearer ${secret}`))) {
    throw new BackendAuthError("Invalid cron secret");
  }
}
