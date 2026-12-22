/**
 * POST /api/committee/exitReport/reject — an Admin rejects a Leader's pending
 * Exit Report. Clears the report and the four exit fields; the member stays
 * ACTIVE. The rejection lives only in the audit log
 * (`MEMBER_EXIT_REPORT_REJECTED`).
 *
 * The body echoes the `exitReportedAt` the Admin saw; a row whose report has
 * since changed (confirmed, rejected, re-filed, or the member left) is a 409.
 *
 * Rejecting the outgoing half of a replacement on its own clears the pairing
 * too; the candidate stays pending as an ordinary add.
 */

import { type NextRequest, NextResponse } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import prisma from "~/lib/prisma";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { readJson } from "~/app/api/lib/routeErrors";
import { MEMBER_CHANGED_MESSAGE } from "~/app/api/lib/exitReportAccess";
import { rejectExitReport } from "~/app/api/lib/membershipExit";
import { buildMembershipAuditSubject } from "~/lib/auditMembershipSubject";
import { rejectExitReportSchema } from "~/lib/validations/committee";

async function rejectExitReportHandler(
  req: NextRequest,
  session: PrivilegedSession,
) {
  const { membershipId, exitReportedAt, note } = await readJson(
    req,
    rejectExitReportSchema,
  );
  const expectedAt = new Date(exitReportedAt);
  const userId = session.user.id;
  const userRole = session.user.privilegeLevel;

  const membership = await prisma.committeeMembership.findUnique({
    where: { id: membershipId },
    include: {
      voterRecord: {
        select: {
          VRCNUM: true,
          firstName: true,
          middleInitial: true,
          lastName: true,
        },
      },
      committeeList: true,
      term: { select: { id: true, label: true } },
    },
  });
  if (!membership) {
    return NextResponse.json(
      { error: "Membership not found" },
      { status: 404 },
    );
  }
  // The audit's before-values come from this read, so it must be the report
  // the Admin saw; the conditional update below re-checks it at write time.
  if (membership.exitReportedAt?.getTime() !== expectedAt.getTime()) {
    return NextResponse.json(
      { error: MEMBER_CHANGED_MESSAGE },
      { status: 409 },
    );
  }

  const outcome = await prisma.$transaction(async (tx) => {
    const rejected = await rejectExitReport(
      tx,
      // The same instant as the row's, checked above.
      { ...membership, exitReportedAt: expectedAt },
      { userId, userRole },
      note ? { rejectionNote: note } : {},
      buildMembershipAuditSubject({
        voterRecord: membership.voterRecord,
        committee: membership.committeeList,
        term: membership.term,
        seatNumber: membership.seatNumber,
      }),
    );
    return rejected ? ("rejected" as const) : ("changed" as const);
  });

  if (outcome === "changed") {
    return NextResponse.json(
      { error: MEMBER_CHANGED_MESSAGE },
      { status: 409 },
    );
  }
  return NextResponse.json({ success: true }, { status: 200 });
}

export const POST = withPrivilege(PrivilegeLevel.Admin, rejectExitReportHandler);
