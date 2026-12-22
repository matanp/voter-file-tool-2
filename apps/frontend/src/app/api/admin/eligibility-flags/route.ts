import { type NextRequest, NextResponse } from "next/server";
import {
  EligibilityFlagReason,
  type EligibilityFlagStatus,
  Prisma,
  PrivilegeLevel,
} from "@prisma/client";
import type { Session } from "next-auth";
import prisma from "~/lib/prisma";
import {
  escapeLikePattern,
  memberNameWhere,
} from "~/app/api/lib/memberNameWhere";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { validateRequest } from "~/app/api/lib/validateRequest";
import { memberSearchTerms } from "~/lib/validations/committee";
import {
  eligibilityFlagsQuerySchema,
  FLAG_LIST_PAGE_SIZE,
} from "~/lib/validations/eligibilityFlags";

const QUERY_PARAMS = [
  "status",
  "reason",
  "termId",
  "committeeListId",
  "town",
  "legDistrict",
  "q",
  "missingCommitteeDistrict",
  "limit",
] as const;

const EXPECTED_DISTRICT_PATH = ["expectedAssemblyDistrict"];

/** The run recorded an explicit null: the committee has no crosswalk row. */
const MISSING_DISTRICT: Prisma.EligibilityFlagWhereInput = {
  reason: EligibilityFlagReason.ASSEMBLY_DISTRICT_MISMATCH,
  details: { path: EXPECTED_DISTRICT_PATH, equals: Prisma.JsonNull },
};

/**
 * Everything else. Not `NOT: MISSING_DISTRICT`: for a flag whose details lack
 * the key, that compares with SQL NULL and drops the row from both lists.
 */
const NOT_MISSING_DISTRICT: Prisma.EligibilityFlagWhereInput = {
  OR: [
    { reason: { not: EligibilityFlagReason.ASSEMBLY_DISTRICT_MISMATCH } },
    { details: { path: EXPECTED_DISTRICT_PATH, equals: Prisma.DbNull } },
    { details: { path: EXPECTED_DISTRICT_PATH, not: Prisma.JsonNull } },
  ],
};

function memberWhere(q: string): Prisma.CommitteeMembershipWhereInput {
  const terms = memberSearchTerms(q);
  return {
    OR: [
      {
        voterRecordId: { contains: escapeLikePattern(q), mode: "insensitive" },
      },
      // No words (",") would match every name.
      ...(terms.length > 0 ? [{ voterRecord: memberNameWhere(terms) }] : []),
    ],
  };
}

/**
 * GET /api/admin/eligibility-flags
 *
 * One page of flags, ordered by town, LD, ED and member, plus counts taken over
 * every match rather than the page:
 *
 * - `total` and `committees`: what the filters match, overall and per committee.
 * - `missingCommitteeDistrictCount`: matches that share the "committee has no
 *   assembly district" cause, whichever side `missingCommitteeDistrict` lists.
 * - `statusCounts` and `areas`: the whole term, whatever the other filters are.
 */
async function getEligibilityFlagsHandler(
  req: NextRequest,
  _session: Session,
) {
  const { searchParams } = new URL(req.url);
  const queryInput = Object.fromEntries(
    QUERY_PARAMS.map((name) => [name, searchParams.get(name) ?? undefined]),
  );

  const validation = validateRequest(queryInput, eligibilityFlagsQuerySchema);
  if (!validation.success) {
    return validation.response;
  }

  const {
    status,
    reason,
    termId,
    committeeListId,
    town,
    legDistrict,
    q,
    missingCommitteeDistrict,
    limit = FLAG_LIST_PAGE_SIZE,
  } = validation.data;

  const termWhere: Prisma.EligibilityFlagWhereInput = termId ? { termId } : {};
  const filterWhere: Prisma.EligibilityFlagWhereInput = {
    ...termWhere,
    ...(status ? { status } : {}),
    ...(reason ? { reason } : {}),
    ...(committeeListId ? { committeeListId } : {}),
    membership: {
      ...(town !== undefined || legDistrict !== undefined
        ? {
            committeeList: {
              ...(town ? { cityTown: town } : {}),
              ...(legDistrict !== undefined ? { legDistrict } : {}),
            },
          }
        : {}),
      ...(q ? memberWhere(q) : {}),
    },
  };
  // AND keeps the cause's own `reason` from overwriting the reason filter.
  const listWhere: Prisma.EligibilityFlagWhereInput =
    missingCommitteeDistrict === undefined
      ? filterWhere
      : {
          AND: [
            filterWhere,
            missingCommitteeDistrict === "only"
              ? MISSING_DISTRICT
              : NOT_MISSING_DISTRICT,
          ],
        };

  try {
    const [flags, matchCounts, missingCommitteeDistrictCount, termCounts] =
      await Promise.all([
        prisma.eligibilityFlag.findMany({
          where: listWhere,
          include: {
            membership: {
              select: {
                id: true,
                status: true,
                seatNumber: true,
                committeeListId: true,
                termId: true,
                voterRecordId: true,
                voterRecord: {
                  select: {
                    VRCNUM: true,
                    firstName: true,
                    lastName: true,
                    party: true,
                    stateAssmblyDistrict: true,
                  },
                },
                committeeList: {
                  select: {
                    id: true,
                    cityTown: true,
                    legDistrict: true,
                    electionDistrict: true,
                  },
                },
                term: {
                  select: {
                    id: true,
                    label: true,
                  },
                },
              },
            },
            reviewedBy: {
              select: {
                id: true,
                name: true,
                email: true,
              },
            },
          },
          orderBy: [
            { membership: { committeeList: { cityTown: "asc" } } },
            { membership: { committeeList: { legDistrict: "asc" } } },
            { membership: { committeeList: { electionDistrict: "asc" } } },
            { membership: { voterRecord: { lastName: "asc" } } },
            { membership: { voterRecord: { firstName: "asc" } } },
            { createdAt: "desc" },
            { id: "asc" },
          ],
          take: limit,
        }),
        prisma.eligibilityFlag.groupBy({
          by: ["committeeListId"],
          where: listWhere,
          _count: { _all: true },
        }),
        prisma.eligibilityFlag.count({
          where: { AND: [filterWhere, MISSING_DISTRICT] },
        }),
        prisma.eligibilityFlag.groupBy({
          by: ["committeeListId", "status"],
          where: termWhere,
          _count: { _all: true },
        }),
      ]);

    const committees = await prisma.committeeList.findMany({
      where: {
        id: { in: [...new Set(termCounts.map((row) => row.committeeListId))] },
      },
      select: {
        id: true,
        cityTown: true,
        legDistrict: true,
        electionDistrict: true,
      },
      orderBy: [
        { cityTown: "asc" },
        { legDistrict: "asc" },
        { electionDistrict: "asc" },
      ],
    });

    const statusCounts: Record<EligibilityFlagStatus, number> = {
      PENDING: 0,
      CONFIRMED: 0,
      DISMISSED: 0,
      RESOLVED_BY_RESCAN: 0,
    };
    for (const row of termCounts) statusCounts[row.status] += row._count._all;

    const matchesByCommittee = new Map(
      matchCounts.map((row) => [row.committeeListId, row._count._all]),
    );
    const areas = new Map(
      committees.map(({ cityTown, legDistrict }) => [
        `${cityTown}:${legDistrict}`,
        { cityTown, legDistrict },
      ]),
    );

    return NextResponse.json(
      {
        flags,
        total: matchCounts.reduce((sum, row) => sum + row._count._all, 0),
        missingCommitteeDistrictCount,
        statusCounts,
        committees: committees.flatMap(({ id, ...committee }) => {
          const count = matchesByCommittee.get(id);
          return count ? [{ committeeListId: id, ...committee, count }] : [];
        }),
        areas: [...areas.values()],
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("Failed to list eligibility flags:", error);
    return NextResponse.json(
      { error: "Failed to list eligibility flags" },
      { status: 500 },
    );
  }
}

export const GET = withPrivilege(PrivilegeLevel.Admin, getEligibilityFlagsHandler);
