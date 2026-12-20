/**
 * Committee detail read model — GET /api/committee/[committeeListId]/detail
 *
 * One call returns everything the workspace detail pane shows for a
 * committee in the active term: identity (id + composite key + term + AD),
 * the grid rollup, seat rows, the designation-weight summary, pending
 * submissions and Exit Reports, Admin-only petition context, and recent
 * membership history.
 * Read-only. See docs/SRS/COMMITTEES_WORKSPACE_UI_IMPLEMENTATION_PLAN.md §5
 * "Detail" and .scratch/committees-workspace/history-inventory.md.
 *
 * Scope (SRS 3.1): unknown id or a committee outside the active term → 404;
 * a Leader whose jurisdictions do not cover the committee → 403 (the
 * convention `fetchCommitteeList` and `designationWeight` already follow).
 *
 * PII: contact (email/phone, including `submissionMetadata` contact), free
 * text notes, eligibility warnings, submitter identity and audit actor names
 * are Admin-only. Decided from `session.user.privilegeLevel`, never from
 * client state. Both rules are applied in `loadCommitteeDetail`.
 */

import { type NextRequest, NextResponse } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import {
  withPrivilege,
  type SessionWithUser,
} from "~/app/api/lib/withPrivilege";
import { getActiveTermId } from "~/app/api/lib/committeeValidation";
import { loadCommitteeDetail } from "~/app/api/lib/committeeDetail";
import { committeeDetailParamsSchema } from "~/lib/validations/committee";

const ROUTE_TAG = "committee/detail";

/** Next.js passes `{ params: Promise<...> }` as the handler's second argument. */
async function resolveRouteParams(context: unknown): Promise<unknown> {
  if (typeof context !== "object" || context === null) return undefined;
  if (!("params" in context)) return undefined;
  return await context.params;
}

async function getCommitteeDetail(
  _req: NextRequest,
  session: SessionWithUser,
  ...contextArgs: unknown[]
) {
  const params = committeeDetailParamsSchema.safeParse(
    await resolveRouteParams(contextArgs[0]),
  );
  if (!params.success) {
    const message = params.error.issues[0]?.message ?? "Invalid request";
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const { committeeListId } = params.data;

  try {
    const activeTermId = await getActiveTermId();
    const privilegeLevel =
      session.user.privilegeLevel ?? PrivilegeLevel.ReadAccess;

    const result = await loadCommitteeDetail({
      committeeListId,
      userId: session.user.id,
      privilegeLevel,
      termId: activeTermId,
    });
    if (result.status === "not_found") {
      return NextResponse.json(
        { error: "Committee not found" },
        { status: 404 },
      );
    }
    if (result.status === "forbidden") {
      return NextResponse.json(
        { error: "You do not have access to this committee" },
        { status: 403 },
      );
    }

    return NextResponse.json(result.detail, { status: 200 });
  } catch (error) {
    const extra = { committeeListId };
    if (
      error instanceof Error &&
      error.message.startsWith("Data integrity error")
    ) {
      Sentry.captureException(error, { tags: { route: ROUTE_TAG }, extra });
      console.error(`[${ROUTE_TAG}]`, error.message);
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    Sentry.captureException(error, { tags: { route: ROUTE_TAG }, extra });
    console.error(`[${ROUTE_TAG}]`, error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export const GET = withPrivilege(PrivilegeLevel.Leader, getCommitteeDetail);
