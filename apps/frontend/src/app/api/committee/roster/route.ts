/**
 * Committee Roster View / grid read model — GET /api/committee/roster
 *
 * One paginated call returns every committee in the caller's scope as an
 * `EdRollup` (grid row), a scope-wide `summary`, the filter values available
 * to the caller, and — unless `includeRows=false` — every seat (occupied and
 * vacant) flattened to rows. Read-only; never mutates seats.
 * See docs/COMMITTEE_ROSTER_VIEW.md and
 * docs/SRS/COMMITTEES_WORKSPACE_UI_IMPLEMENTATION_PLAN.md §5 "Grid".
 */

import { type NextRequest, NextResponse } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import prisma from "~/lib/prisma";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import {
  ACTIVE_MEMBERSHIP_STATUS,
  getActiveTermId,
} from "~/app/api/lib/committeeValidation";
import { loadCommitteeGrid } from "~/app/api/lib/committeeGrid";
import { canSeeMemberContact } from "~/app/api/lib/committeeRead";
import { ROSTER_ORDER } from "~/app/api/lib/committeeRollups";
import {
  buildSeatRosterRows,
  type RosterCommittee,
} from "./buildSeatRosterRows";
import {
  rosterQuerySchema,
  type EdRollup,
  type RosterResponse,
} from "~/lib/validations/committee";

/**
 * Slices one page out of the ordered scope. `cursor` is the committeeListId of
 * the last rollup on the previous page; null means "start from the beginning".
 * Returns null when the cursor is not in scope (stale or foreign).
 */
function paginateRollups(
  rollups: EdRollup[],
  cursor: number | undefined,
  limit: number,
): { page: EdRollup[]; nextCursor: number | null } | null {
  let start = 0;
  if (cursor !== undefined) {
    const index = rollups.findIndex((r) => r.committeeListId === cursor);
    if (index === -1) return null;
    start = index + 1;
  }
  const page = rollups.slice(start, start + limit);
  const last = page[page.length - 1];
  const nextCursor =
    last !== undefined && start + limit < rollups.length
      ? last.committeeListId
      : null;
  return { page, nextCursor };
}

async function getRoster(req: NextRequest, session: PrivilegedSession) {
  const params = req.nextUrl.searchParams;
  const queryParams = {
    cityTown: params.get("cityTown") ?? undefined,
    legDistrict: params.get("legDistrict") ?? undefined,
    cursor: params.get("cursor") ?? undefined,
    limit: params.get("limit") ?? undefined,
    includeRows: params.get("includeRows") ?? undefined,
  };

  const parsed = rosterQuerySchema.safeParse(queryParams);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Invalid request";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const { cityTown, legDistrict, cursor, limit, includeRows } = parsed.data;

  try {
    const activeTermId = await getActiveTermId();
    const privilegeLevel =
      session.user.privilegeLevel ?? PrivilegeLevel.ReadAccess;
    const includeContact = canSeeMemberContact(privilegeLevel);

    const { where, rollups, maxSeatsPerLted, filters, summary } =
      await loadCommitteeGrid({
        userId: session.user.id,
        privilegeLevel,
        termId: activeTermId,
        cityTown,
        legDistrict,
      });
    const rollupOptions = { termId: activeTermId, maxSeatsPerLted };

    const paged = paginateRollups(rollups, cursor, limit);
    if (paged === null) {
      return NextResponse.json(
        { error: "cursor is not in scope; restart from the first page" },
        { status: 400 },
      );
    }
    const { page, nextCursor } = paged;

    const response: RosterResponse = {
      scope: {
        ...(cityTown !== undefined ? { cityTown } : {}),
        ...(legDistrict !== undefined ? { legDistrict } : {}),
      },
      filters,
      edRollups: page,
      summary,
      nextCursor,
    };

    if (includeRows && page.length > 0) {
      // Seat rows only for the page: this is the only query that touches
      // voter records, and thus the only place contact can enter the response.
      const pendingByCommittee = new Map(
        page.map((r) => [r.committeeListId, r.pendingCount]),
      );
      const pageCommittees = await prisma.committeeList.findMany({
        where: { ...where, id: { in: page.map((r) => r.committeeListId) } },
        include: {
          seats: { orderBy: { seatNumber: "asc" } },
          memberships: {
            where: { status: ACTIVE_MEMBERSHIP_STATUS, termId: activeTermId },
            include: { voterRecord: true },
          },
        },
        orderBy: ROSTER_ORDER,
      });
      const { rows } = buildSeatRosterRows(
        pageCommittees.map(
          (c): RosterCommittee => ({
            ...c,
            pendingCount: pendingByCommittee.get(c.id) ?? 0,
          }),
        ),
        { ...rollupOptions, includeContact },
      );
      response.rows = rows;
    } else if (includeRows) {
      response.rows = [];
    }

    return NextResponse.json(response, { status: 200 });
  } catch (error) {
    const extra = {
      cityTown: cityTown ?? null,
      legDistrict: legDistrict ?? null,
    };
    if (
      error instanceof Error &&
      error.message.startsWith("Data integrity error")
    ) {
      Sentry.captureException(error, {
        tags: { route: "committee/roster" },
        extra,
      });
      console.error("[committee/roster]", error.message);
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    Sentry.captureException(error, {
      tags: { route: "committee/roster" },
      extra,
    });
    console.error("[committee/roster]", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export const GET = withPrivilege(PrivilegeLevel.Leader, getRoster);
