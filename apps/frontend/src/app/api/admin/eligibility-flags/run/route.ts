import { type NextRequest, NextResponse } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import type { Session } from "next-auth";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { readJson } from "~/app/api/lib/routeErrors";
import { runEligibilityFlaggingSchema } from "~/lib/validations/eligibilityFlags";
import prisma from "~/lib/prisma";
import { runBoeEligibilityFlagging } from "@voter-file-tool/shared-prisma";

// Vercel's default would kill a county-wide rescan mid-write.
export const maxDuration = 60;

async function runEligibilityFlagsHandler(
  req: NextRequest,
  _session: Session,
) {
  // An empty body is allowed: it runs against the active term.
  const { termId } = await readJson(req, runEligibilityFlaggingSchema, {
    emptyBody: {},
  });

  const summary = await runBoeEligibilityFlagging(prisma, { termId });
  return NextResponse.json(summary, { status: 200 });
}

export const POST = withPrivilege(
  PrivilegeLevel.Admin,
  runEligibilityFlagsHandler,
);
