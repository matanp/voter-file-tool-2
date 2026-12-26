import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { blankToNull } from "~/lib/blankToNull";
import prisma from "~/lib/prisma";
import {
  removeCommitteeDataSchema,
  resignCommitteeDataSchema,
  type RemoveCommitteeData,
  type ResignCommitteeData,
} from "~/lib/validations/committee";
import { PrivilegeLevel } from "@prisma/client";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { readJson } from "~/app/api/lib/routeErrors";
import {
  calendarDateToDb,
  toDbSentinelValue,
} from "@voter-file-tool/shared-validators";
import { ACTIVE_MEMBERSHIP_STATUS, getActiveTermId } from "~/app/api/lib/committeeValidation";
import type { Session } from "next-auth";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import {
  buildMembershipAuditSubject,
  mergeAuditMetadata,
} from "~/lib/auditMembershipSubject";
import {
  supersededExitReportMetadata,
  writeMembershipExit,
  type MembershipExit,
} from "~/app/api/lib/membershipExit";
import type { ResignationLetter, StagedLetter } from "~/lib/resignationLetter";
import {
  discardPromotedLetter,
  promoteStagedLetter,
  releaseStagedLetter,
} from "~/app/api/lib/resignationLetterStorage";
import { MEMBER_CHANGED_MESSAGE } from "~/app/api/lib/exitReportAccess";
import { VOTER_NAME_SELECT } from "~/lib/personName";

/**
 * SRS 2.3 / 2.5 — Admin records a resignation (`action: "RESIGN"`) or removes a
 * member, through the shared exit helper. A pending Exit Report on the member
 * is superseded (confirming one goes through `/api/committee/exitReport/confirm`).
 *
 * Resignation Letters (ticket 08): a resignation may carry the Admin's own
 * upload (`letter`), which replaces any letter on a pending report; without
 * one, the pending report's letter is kept. A removal clears it.
 */
async function removeCommitteeHandler(req: NextRequest, session: Session) {
  const body = await readJson(req, z.unknown());
  const isResign =
    typeof body === "object" &&
    body !== null &&
    (body as { action?: string }).action === "RESIGN";

  const data: RemoveCommitteeData | ResignCommitteeData = isResign
    ? resignCommitteeDataSchema.parse(body)
    : removeCommitteeDataSchema.parse(body);

  const { cityTown, legDistrict, electionDistrict, memberId } = data;

  if (!session.user?.id) {
    return NextResponse.json(
      { error: "Authentication required" },
      { status: 401 },
    );
  }
  const userId = session.user.id;
  const userRole = session.user.privilegeLevel;
  const legDistrictForDb = toDbSentinelValue(legDistrict);
  let staged: StagedLetter | undefined;
  let promoted: ResignationLetter | null = null;

  try {
    const activeTermId = await getActiveTermId();

    const committee = await prisma.committeeList.findUnique({
      where: {
        cityTown_legDistrict_electionDistrict_termId: {
          cityTown,
          legDistrict: legDistrictForDb,
          electionDistrict,
          termId: activeTermId,
        },
      },
      include: { term: { select: { id: true, label: true } } },
    });

    if (!committee) {
      return NextResponse.json(
        { error: "Committee not found" },
        { status: 404 },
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
    });

    if (!membership) {
      return NextResponse.json(
        { error: "Member not found in this committee" },
        { status: 404 },
      );
    }

    if (membership.status !== ACTIVE_MEMBERSHIP_STATUS) {
      return NextResponse.json(
        {
          error: "Member does not have an active membership in this committee",
        },
        { status: 400 },
      );
    }

    const voterRecord = await prisma.voterRecord.findUnique({
      where: { VRCNUM: memberId },
      select: VOTER_NAME_SELECT,
    });

    if (!voterRecord) {
      return NextResponse.json(
        { error: "Member not found" },
        { status: 404 },
      );
    }

    const membershipSubject = buildMembershipAuditSubject({
      voterRecord,
      committee,
      term: committee.term,
      seatNumber: membership.seatNumber,
    });

    let exit: MembershipExit;
    let action: "MEMBER_RESIGNED" | "MEMBER_REMOVED";
    let afterValue: Record<string, unknown>;
    let baseMetadata: Record<string, unknown> | undefined;
    if (isResign) {
      const resignData = data as ResignCommitteeData;
      const trimmedNotes = blankToNull(resignData.removalNotes);
      staged = resignData.letter;
      if (staged) {
        const result = await promoteStagedLetter(staged, membership.id);
        if (!result.ok) {
          return NextResponse.json(
            { error: result.error, letterRejected: true },
            { status: result.status },
          );
        }
        promoted = result.letter;
      }
      exit = {
        status: "RESIGNED",
        resignationDateReceived: calendarDateToDb(
          resignData.resignationDateReceived,
        ),
        resignationMethod: resignData.resignationMethod,
        removalReason: null,
        removalNotes: trimmedNotes,
        letter: promoted ?? "keepReported",
      };
      action = "MEMBER_RESIGNED";
      afterValue = {
        status: "RESIGNED",
        resignationDateReceived: resignData.resignationDateReceived,
        resignationMethod: resignData.resignationMethod,
        ...(trimmedNotes ? { removalNotes: trimmedNotes } : {}),
      };
      baseMetadata = promoted ? { resignationLetterKey: promoted.key } : undefined;
    } else {
      const removeData = data as RemoveCommitteeData;
      const trimmedNotes = blankToNull(removeData.removalNotes);
      exit = {
        status: "REMOVED",
        resignationDateReceived: null,
        resignationMethod: null,
        removalReason: removeData.removalReason,
        removalNotes: trimmedNotes,
      };
      action = "MEMBER_REMOVED";
      afterValue = {
        status: "REMOVED",
        removalReason: removeData.removalReason,
        ...(trimmedNotes ? { removalNotes: trimmedNotes } : {}),
      };
      baseMetadata = { source: "manual" };
    }

    const outcome = await prisma.$transaction(async (tx) => {
      const result = await writeMembershipExit(tx, membership, exit);
      if (result.kind !== "written") return result.kind;

      await logAuditEventOrThrow(tx, {
        actor: { userId, userRole },
        action: action,
        entity: { type: "CommitteeMembership", id: membership.id },
        before: {
          status: ACTIVE_MEMBERSHIP_STATUS,
          ...(membership.seatNumber != null
            ? { seatNumber: membership.seatNumber }
            : {}),
        },
        after: afterValue,
        metadata: mergeAuditMetadata(
          { ...baseMetadata, ...supersededExitReportMetadata(result) },
          membershipSubject,
        ),
      });
      return "written" as const;
    });

    if (outcome !== "written") {
      await discardPromotedLetter(promoted);
      return NextResponse.json(
        { error: MEMBER_CHANGED_MESSAGE },
        { status: 409 },
      );
    }

    if (staged && promoted) await releaseStagedLetter(staged);

    return NextResponse.json({ status: "success" }, { status: 200 });
  } catch (error) {
    // Don't leave a promoted letter behind for a write that didn't happen.
    await discardPromotedLetter(promoted);
    throw error;
  }
}

export const POST = withPrivilege(PrivilegeLevel.Admin, removeCommitteeHandler);
