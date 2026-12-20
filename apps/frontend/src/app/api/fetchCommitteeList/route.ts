import { type NextRequest, NextResponse } from "next/server";
import prisma from "~/lib/prisma";
import {
  withPrivilege,
  type SessionWithUser,
} from "~/app/api/lib/withPrivilege";
import { PrivilegeLevel, type Prisma, type Seat } from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import { validateRequest } from "~/app/api/lib/validateRequest";
import {
  fetchCommitteeListQuerySchema,
  type FetchCommitteeListQuery,
} from "~/lib/validations/committee";
import type { z } from "zod";
import { toDbSentinelValue } from "@voter-file-tool/shared-validators";
import {
  getActiveTermId,
  getGovernanceConfig,
} from "~/app/api/lib/committeeValidation";
import {
  activeCommitteeInclude,
  buildDesignationWeightSummary,
  canAccessCommittee,
} from "~/app/api/lib/committeeRead";
import { findCommitteeAssemblyDistrict } from "@voter-file-tool/shared-prisma";
import { hasPrivilegeFor } from "~/lib/utils";

type ActiveMembership = Prisma.CommitteeMembershipGetPayload<{
  include: { voterRecord: true };
}>;

/**
 * A member as callers below Admin get them: the seat and the voter record,
 * without contact info or date of birth. Leaves out the rest of the membership
 * row, including submitted contact and notes, petition results, and who
 * submitted or reported what.
 */
function membershipBelowAdmin({
  voterRecord,
  membershipType,
  seatNumber,
}: ActiveMembership) {
  return {
    voterRecord: { ...voterRecord, email: null, telephone: null, DOB: null },
    membershipType,
    seatNumber,
  };
}

/** A seat as callers below Admin get it: without when its petition outcome was recorded. */
function seatBelowAdmin({ id, seatNumber, isPetitioned, weight }: Seat) {
  return { id, seatNumber, isPetitioned, weight };
}

async function getCommitteeList(req: NextRequest, session: SessionWithUser) {
  // Extract query parameters
  const legDistrictValues = req.nextUrl.searchParams.getAll("legDistrict");
  const legDistrictParam =
    legDistrictValues.length > 0 ? legDistrictValues[0] : undefined;

  // Validate multiple legDistrict parameters if provided
  if (legDistrictValues.length > 1) {
    for (const value of legDistrictValues) {
      if (value && value.trim() !== "") {
        const testParams = {
          electionDistrict: req.nextUrl.searchParams.get("electionDistrict"),
          cityTown: req.nextUrl.searchParams.get("cityTown"),
          legDistrict: value,
        };

        const validation = validateRequest(
          testParams,
          fetchCommitteeListQuerySchema as z.ZodType<FetchCommitteeListQuery>,
        );

        if (!validation.success) {
          return validation.response;
        }
      }
    }
  }

  const queryParams = {
    electionDistrict: req.nextUrl.searchParams.get("electionDistrict"),
    cityTown: req.nextUrl.searchParams.get("cityTown"),
    legDistrict: legDistrictParam ?? undefined,
    includeDesignationWeightSummary:
      req.nextUrl.searchParams.get("includeDesignationWeightSummary") ??
      undefined,
  };

  const validation = validateRequest(
    queryParams,
    fetchCommitteeListQuerySchema as z.ZodType<FetchCommitteeListQuery>,
  );

  if (!validation.success) {
    return validation.response;
  }

  const {
    electionDistrict,
    cityTown,
    legDistrict,
    includeDesignationWeightSummary,
  } = validation.data;

  try {
    const parsedLegDistrict = toDbSentinelValue(legDistrict ?? undefined);
    const parsedElectionDistrict = Number(electionDistrict);
    const activeTermId = await getActiveTermId();

    const committee = await prisma.committeeList.findUnique({
      where: {
        cityTown_legDistrict_electionDistrict_termId: {
          cityTown: cityTown ?? "",
          legDistrict: parsedLegDistrict,
          electionDistrict: parsedElectionDistrict,
          termId: activeTermId,
        },
      },
      // SRS 1.2 / 1.4 — active memberships with voter data + seat roster
      include: activeCommitteeInclude(activeTermId),
    });

    if (!committee) {
      return NextResponse.json(
        { error: "Committee not found" },
        { status: 404 },
      );
    }

    // SRS 3.1 — Leader may only fetch committees in their jurisdictions
    const privilegeLevel =
      session.user.privilegeLevel ?? PrivilegeLevel.ReadAccess;
    const allowed = await canAccessCommittee({
      userId: session.user.id,
      privilegeLevel,
      termId: activeTermId,
      committee,
    });
    if (!allowed) {
      return NextResponse.json(
        { error: "You do not have access to this committee" },
        { status: 403 },
      );
    }

    const [config, assemblyDistrict] = await Promise.all([
      getGovernanceConfig(),
      // A fact about the committee, so it's returned whether or not the AD
      // check is on; AddCommitteeForm's eligible-only filter needs both.
      findCommitteeAssemblyDistrict(prisma, committee),
    ]);
    const designationWeightSummary = includeDesignationWeightSummary
      ? buildDesignationWeightSummary(committee, activeTermId)
      : undefined;

    return NextResponse.json(
      {
        ...committee,
        ...(hasPrivilegeFor(privilegeLevel, PrivilegeLevel.Admin)
          ? {}
          : {
              memberships: committee.memberships.map(membershipBelowAdmin),
              seats: committee.seats.map(seatBelowAdmin),
            }),
        maxSeatsPerLted: config.maxSeatsPerLted,
        assemblyDistrict,
        requireAssemblyDistrictMatch: config.requireAssemblyDistrictMatch,
        ...(designationWeightSummary ? { designationWeightSummary } : {}),
      },
      { status: 200 },
    );
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.startsWith("Data integrity error")
    ) {
      Sentry.captureException(error, {
        tags: { route: "fetchCommitteeList" },
        extra: {
          cityTown,
          electionDistrict,
          legDistrict: legDistrict ?? null,
          includeDesignationWeightSummary:
            includeDesignationWeightSummary ?? null,
        },
      });
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error(error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export const GET = withPrivilege(PrivilegeLevel.Leader, getCommitteeList);
