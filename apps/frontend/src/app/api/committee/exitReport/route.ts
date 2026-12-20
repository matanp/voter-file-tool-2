/**
 * POST /api/committee/exitReport — a Leader (RequestAccess and above) reports
 * that an ACTIVE member resigned or should be removed. The member stays ACTIVE
 * and seated until an Admin confirms it as reported
 * (`/api/committee/exitReport/confirm`) or rejects it
 * (`/api/committee/exitReport/reject`).
 *
 * Refuses: committees outside a Leader's jurisdictions (403), members who
 * aren't ACTIVE (400), and members who already have a pending report (409,
 * via a conditional update so two concurrent reports can't both land).
 *
 * A resignation may carry a Resignation Letter (ticket 08): the staging key
 * from `/api/committee/resignation-letter/upload-url`. The file's size and
 * first bytes are checked here, and it is copied into the membership's prefix
 * before the report is written (400 if it fails). The staging copy is deleted
 * only once the report lands, so a failed submit can be retried.
 */

import { type NextRequest, NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { PrivilegeLevel } from "@prisma/client";
import { toDbSentinelValue } from "@voter-file-tool/shared-validators";
import prisma from "~/lib/prisma";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { validateRequest } from "~/app/api/lib/validateRequest";
import {
  ACTIVE_MEMBERSHIP_STATUS,
  getActiveTermId,
} from "~/app/api/lib/committeeValidation";
import { leaderMayActOnCommittee } from "~/app/api/lib/exitReportAccess";
import { fileExitReport } from "~/app/api/lib/membershipExit";
import type { ResignationLetter } from "~/lib/resignationLetter";
import {
  discardPromotedLetter,
  promoteStagedLetter,
  releaseStagedLetter,
} from "~/app/api/lib/resignationLetterStorage";
import {
  exitReportedAuditValue,
  toExitReportInput,
} from "~/app/api/lib/exitReportInput";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import {
  buildMembershipAuditSubject,
  mergeAuditMetadata,
} from "~/lib/auditMembershipSubject";
import { reportExitDataSchema } from "~/lib/validations/committee";

async function reportExitHandler(req: NextRequest, session: PrivilegedSession) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON format" },
      { status: 400 },
    );
  }

  const validation = validateRequest(body, reportExitDataSchema);
  if (!validation.success) return validation.response;

  const {
    cityTown,
    legDistrict,
    electionDistrict,
    memberId,
    letter: stagedLetter,
    ...fields
  } = validation.data;
  const userId = session.user.id;
  const userRole = session.user.privilegeLevel;
  // A copy made for this report; deleted again if the report doesn't land.
  let promoted: ResignationLetter | null = null;

  try {
    const activeTermId = await getActiveTermId();

    const committee = await prisma.committeeList.findUnique({
      where: {
        cityTown_legDistrict_electionDistrict_termId: {
          cityTown,
          legDistrict: toDbSentinelValue(legDistrict),
          electionDistrict,
          termId: activeTermId,
        },
      },
      include: { term: { select: { id: true, label: true } } },
    });
    if (!committee) {
      return NextResponse.json(
        { success: false, error: "Committee not found in the active term" },
        { status: 404 },
      );
    }

    const allowed = await leaderMayActOnCommittee({
      userId,
      privilegeLevel: userRole,
      termId: activeTermId,
      committee,
    });
    if (!allowed) {
      return NextResponse.json(
        {
          success: false,
          error: "You do not have jurisdiction access for this committee",
        },
        { status: 403 },
      );
    }

    const membership = await prisma.committeeMembership.findUnique({
      where: {
        voterRecordId_committeeListId_termId: {
          voterRecordId: memberId,
          committeeListId: committee.id,
          termId: activeTermId,
        },
      },
      include: {
        voterRecord: {
          select: {
            VRCNUM: true,
            firstName: true,
            middleInitial: true,
            lastName: true,
          },
        },
      },
    });
    if (!membership) {
      return NextResponse.json(
        { success: false, error: "Member not found in this committee" },
        { status: 404 },
      );
    }
    if (membership.status !== ACTIVE_MEMBERSHIP_STATUS) {
      return NextResponse.json(
        {
          success: false,
          error: "Member does not have an active membership in this committee",
        },
        { status: 400 },
      );
    }
    if (membership.exitReportedAt !== null) {
      return NextResponse.json(
        {
          success: false,
          error: "An exit has already been reported for this member",
        },
        { status: 409 },
      );
    }

    if (stagedLetter) {
      const result = await promoteStagedLetter(stagedLetter, membership.id);
      if (!result.ok) {
        return NextResponse.json(
          { success: false, error: result.error, letterRejected: true },
          { status: result.status },
        );
      }
      promoted = result.letter;
    }

    const reported = toExitReportInput(fields, userId, promoted);

    const reportedAt = await prisma.$transaction(async (tx) => {
      const at = await fileExitReport(tx, membership.id, reported);
      if (at === null) return null;

      await logAuditEventOrThrow(tx, {
        actor: { userId, userRole },
        action: "MEMBER_EXIT_REPORTED",
        entity: { type: "CommitteeMembership", id: membership.id },
        before: { status: ACTIVE_MEMBERSHIP_STATUS },
        after: exitReportedAuditValue(at, reported),
        metadata: mergeAuditMetadata(
          promoted
            ? {
                resignationLetterKey: promoted.key,
                resignationLetterFileName: promoted.fileName,
              }
            : undefined,
          buildMembershipAuditSubject({
            voterRecord: membership.voterRecord,
            committee,
            term: committee.term,
            seatNumber: membership.seatNumber,
          }),
        ),
      });
      return at;
    });

    if (reportedAt === null) {
      await discardPromotedLetter(promoted);
      // Lost a race: another report landed, or the member left, since the read.
      return NextResponse.json(
        {
          success: false,
          error:
            "This member changed, refresh. An exit may already have been reported.",
        },
        { status: 409 },
      );
    }

    if (stagedLetter && promoted) await releaseStagedLetter(stagedLetter);

    return NextResponse.json(
      { success: true, exitReportedAt: reportedAt.toISOString() },
      { status: 201 },
    );
  } catch (error) {
    await discardPromotedLetter(promoted);
    Sentry.captureException(error, {
      tags: { operation: "reportExit" },
      extra: { cityTown, legDistrict, electionDistrict, memberId },
    });
    console.error(error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 },
    );
  }
}

export const POST = withPrivilege(
  PrivilegeLevel.RequestAccess,
  reportExitHandler,
);
