import { type NextRequest, NextResponse } from "next/server";
import prisma from "~/lib/prisma";
import { fetchFilteredDataSchema } from "../lib/utils";
import { readJson } from "../lib/routeErrors";
import {
  applyValueAliases,
  convertPrismaVoterRecordToAPI,
  buildPrismaWhereClause,
  normalizeSearchQuery,
} from "@voter-file-tool/shared-validators";
import type { Prisma } from "@prisma/client";
import { withPrivilege, type PrivilegedSession } from "../lib/withPrivilege";
import { PrivilegeLevel } from "@prisma/client";
import { committeesForRecords } from "../lib/recordSearchCommittees";
import type { RecordSearchCommittees } from "~/lib/recordSearch";

/**
 * Record search. Open to ReadAccess. With `includeCommittee: true` (sent only
 * by the record search page), each record gains `activeCommittee` (the one the
 * voter serves on), `pendingCommittees` (those they are submitted for) and
 * `homeCommittee` (the one for their ED) when the caller's real role may see that
 * committee (see `committeesForRecords`). Otherwise the
 * keys are absent and no lookup runs.
 */
async function fetchFilteredDataHandler(
  req: NextRequest,
  session: PrivilegedSession,
) {
  // A malformed or truncated body (e.g. a request the client aborted) is the
  // caller's error, not a server failure: readJson answers it with a 400.
  const { searchQuery, pageSize, page, includeCommittee } = await readJson(
    req,
    fetchFilteredDataSchema,
  );
  const expanded = await applyValueAliases(
    prisma,
    normalizeSearchQuery(searchQuery),
  );

  const query: Prisma.VoterRecordWhereInput =
    buildPrismaWhereClause(expanded);

  // use cursor based pagination if performance becomes a problem
  const records = await prisma.voterRecord.findMany({
    where: query,
    // VRCNUM keeps same-name voters in one order, so pages don't repeat or skip any.
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { VRCNUM: "asc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });

  const totalRecords = await prisma.voterRecord.count({
    where: query,
  });

  const committees = includeCommittee
    ? await committeesForRecords(records, session.user)
    : new Map<string, RecordSearchCommittees>();

  // Convert Prisma records to API format (Date -> string conversion)
  const apiRecords = records.map((record) => ({
    ...convertPrismaVoterRecordToAPI(record),
    ...committees.get(record.VRCNUM),
  }));

  return NextResponse.json(
    { data: apiRecords, totalRecords: totalRecords },
    { status: 200 },
  );
}

export const POST = withPrivilege(
  PrivilegeLevel.ReadAccess,
  fetchFilteredDataHandler,
);
