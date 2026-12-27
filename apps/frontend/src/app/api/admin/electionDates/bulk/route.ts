import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { PrivilegeLevel } from "@prisma/client";
import { revalidatePath } from "next/cache";
import {
  calendarDateFromDb,
  calendarDateToDb,
  type CalendarDate,
} from "@voter-file-tool/shared-validators";
import prisma from "~/lib/prisma";
import { logAuditEvent } from "~/lib/auditLog";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import {
  electionDateInputSchema,
  MAX_BULK_ROWS,
  utcDayRange,
} from "~/lib/electionConfigParsing";
import { toElectionDay, type ElectionDay } from "~/lib/electionDateUtils";
import { readJson } from "~/app/api/lib/routeErrors";

const bulkElectionDatesSchema = z.object({
  dates: z
    .array(
      // Keeps the text as typed, to name it in `skipped`.
      z
        .string()
        .transform((input) => ({ input, date: input }))
        .pipe(z.object({ input: z.string(), date: electionDateInputSchema })),
    )
    .min(1, "At least one date is required")
    .max(MAX_BULK_ROWS, `At most ${MAX_BULK_ROWS} dates per request`),
});

/**
 * Creates many election dates in one request.
 *
 * Everything the client's preview computed is recomputed here: the cap, the strict
 * calendar-date parse, the in-batch dedupe and the existing-record precheck. The response
 * is `{ created, skipped }` — there is deliberately no `failed` array, because no
 * execution path can populate one: a row that loses to the precheck is a skip, and a row
 * that collides at the DB is dropped by `skipDuplicates` rather than failing the batch.
 */
async function bulkCreateElectionDatesHandler(
  request: NextRequest,
  session: PrivilegedSession,
) {
  const parsed = await readJson(request, bulkElectionDatesSchema);

  // In-batch dedupe by UTC day, first wins.
  const candidates: typeof parsed.dates = [];
  const seen = new Set<CalendarDate>();
  const skipped: string[] = [];
  for (const candidate of parsed.dates) {
    if (seen.has(candidate.date)) {
      skipped.push(candidate.input);
      continue;
    }
    seen.add(candidate.date);
    candidates.push(candidate);
  }

  const { created } = await prisma.$transaction(async (tx) => {
    // Match by UTC day, never by exact instant: a stray non-midnight row would be
    // missed by an equality precheck, pass the `@unique` index (it is a different
    // instant), and land as a silent duplicate — two Nov 3 entries in the dropdown.
    const existing = await tx.electionDate.findMany({
      where: {
        OR: candidates.map(({ date }) => ({
          date: utcDayRange(calendarDateToDb(date)),
        })),
      },
    });
    const existingKeys = new Set(
      existing.map((record) => calendarDateFromDb(record.date)),
    );

    const toCreate = candidates.filter(
      ({ date }) => !existingKeys.has(date),
    );

    // `skipDuplicates` keys off the DB unique index, so it is a backstop for the race
    // between the precheck and the insert, not a replacement for the day-range
    // precheck above.
    const createdRecords: ElectionDay[] =
      toCreate.length > 0
        ? (
            await tx.electionDate.createManyAndReturn({
              data: toCreate.map(({ date }) => ({
                date: calendarDateToDb(date),
              })),
              skipDuplicates: true,
            })
          ).map(toElectionDay)
        : [];

    return { created: createdRecords };
  });

  // Anything not in `created` is a skip: either it matched an existing row in the
  // precheck, or it passed the precheck and lost the race to a concurrent insert
  // (Postgres skipped it). Neither is a failure.
  const createdKeys = new Set(created.map((record) => record.date));
  for (const { input, date } of candidates) {
    if (!createdKeys.has(date)) {
      skipped.push(input);
    }
  }

  if (created.length > 0) {
    // Fail-open: election-config bulk adds are reference/config telemetry, not
    // membership state. A failed audit write must not stop an admin loading their
    // election dates.
    await logAuditEvent(prisma, {
      actor: { userId: session.user.id, userRole: session.user.privilegeLevel },
      action: "ELECTION_DATES_BULK_CREATED",
      entity: { type: "ElectionDate", id: `bulk-${Date.now()}` },
      before: null,
      after: { created },
      metadata: { createdCount: created.length, skippedCount: skipped.length },
    });
  }

  revalidatePath("/petitions");

  return NextResponse.json({ created, skipped }, { status: 201 });
}

export const POST = withPrivilege(
  PrivilegeLevel.Admin,
  bulkCreateElectionDatesHandler,
);
