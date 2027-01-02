import { NextResponse, type NextRequest } from "next/server";
import { PrivilegeLevel, Prisma } from "@prisma/client";
import { undoCommitteeDiscrepancySchema } from "@voter-file-tool/shared-validators";
import prisma from "~/lib/prisma";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { readJson } from "~/app/api/lib/routeErrors";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import {
  buildMembershipAuditSubject,
  mergeAuditMetadata,
} from "~/lib/auditMembershipSubject";
import { clearSeatPetitionedByUndoneAccept } from "~/app/api/lib/seatUtils";
import {
  acceptMarkedSeatPetitioned,
  buildDecisionMetadata,
  compensatingAuditActionForStatus,
  lockDiscrepancyForUpdate,
  membershipBeforeToRestore,
  membershipMatchesAfter,
  parseResolutionMetadata,
  snapshotMembershipAfter,
  type DiscrepancyDecisionMetadata,
} from "~/app/api/lib/committeeDiscrepancyResolution";
import {
  supersededExitReportMetadata,
  writeMembershipExit,
  writeMembershipLeavingActive,
} from "~/app/api/lib/membershipExit";
import { VOTER_NAME_SELECT } from "~/lib/personName";

type UndoTxResult =
  | { kind: "success"; addressRestoreSkipped: boolean }
  | { kind: "not_found" }
  | { kind: "not_resolved" }
  | { kind: "membership_diverged" };

async function undoCommitteeDiscrepancyHandler(
  req: NextRequest,
  session: PrivilegedSession,
) {
  const { VRCNUM } = await readJson(req, undoCommitteeDiscrepancySchema);
  const actorUserId = session.user.id;
  const actorRole = session.user.privilegeLevel;

  const result: UndoTxResult = await prisma.$transaction(async (tx) => {
    const initialDiscrepancy = await tx.committeeUploadDiscrepancy.findUnique({
      where: { VRCNUM },
      select: { committeeId: true },
    });

    if (!initialDiscrepancy) {
      return { kind: "not_found" as const };
    }

    await tx.$queryRaw`
      SELECT id
      FROM "CommitteeList"
      WHERE id = ${initialDiscrepancy.committeeId}
      FOR UPDATE
    `;

    const discrepancy = await lockDiscrepancyForUpdate(tx, VRCNUM);
    if (!discrepancy) {
      return { kind: "not_found" as const };
    }

    if (discrepancy.resolvedAt == null || discrepancy.resolution == null) {
      return { kind: "not_resolved" as const };
    }

    const resolutionMetadata = parseResolutionMetadata(
      discrepancy.resolutionMetadata,
    );
    if (resolutionMetadata == null) {
      return { kind: "not_resolved" as const };
    }

    let addressRestoreSkipped = false;
    let seatPetitioned: boolean | undefined;
    let seatPetitionedCleared: boolean | undefined;

    if (
      resolutionMetadata.membershipId != null &&
      resolutionMetadata.membershipAfter != null
    ) {
      await tx.$queryRaw`
        SELECT id
        FROM "CommitteeMembership"
        WHERE id = ${resolutionMetadata.membershipId}
        FOR UPDATE
      `;

      const currentMembership = await tx.committeeMembership.findUnique({
        where: { id: resolutionMetadata.membershipId },
      });

      if (
        !membershipMatchesAfter(
          currentMembership,
          resolutionMetadata.membershipAfter,
        )
      ) {
        return { kind: "membership_diverged" as const };
      }
      // A petition win leaves a sitting member's status, seat and activatedAt as they were.
      if (
        currentMembership?.petitionSeatNumber != null &&
        (await tx.seat.count({
          where: {
            committeeListId: currentMembership.committeeListId,
            termId: currentMembership.termId,
            seatNumber: currentMembership.petitionSeatNumber,
            petitionOutcomeRecordedAt: { gte: discrepancy.resolvedAt },
          },
        })) > 0
      ) {
        return { kind: "membership_diverged" as const };
      }

      const voterRecord = await tx.voterRecord.findUnique({
        where: { VRCNUM },
        select: VOTER_NAME_SELECT,
      });

      if (resolutionMetadata.membershipOutcome === "created") {
        const beforeSnapshot = snapshotMembershipAfter(currentMembership!);

        const exitResult = await writeMembershipExit(tx, currentMembership!, {
          status: "REMOVED",
          resignationDateReceived: null,
          resignationMethod: null,
          removalReason: "OTHER",
          removalNotes: "Undo of discrepancy accept",
          extra: { seatNumber: null },
        });
        if (exitResult.kind !== "written") {
          return { kind: "membership_diverged" as const };
        }
        const updatedMembership = exitResult.membership;

        if (voterRecord) {
          await logAuditEventOrThrow(tx, {
            actor: { userId: actorUserId, userRole: actorRole },
            action: "MEMBER_REMOVED",
            entity: { type: "CommitteeMembership", id: updatedMembership.id },
            before: beforeSnapshot,
            after: snapshotMembershipAfter(updatedMembership),
            metadata: mergeAuditMetadata(
              {
                source: "discrepancy_undo",
                ...supersededExitReportMetadata(exitResult),
              },
              buildMembershipAuditSubject({
                voterRecord,
                committee: discrepancy.committee,
                term: discrepancy.committee.term,
                seatNumber: null,
              }),
            ),
          });
        }
      } else if (
        resolutionMetadata.membershipOutcome === "reactivated" &&
        resolutionMetadata.membershipBefore != null
      ) {
        const beforeSnapshot = snapshotMembershipAfter(currentMembership!);
        const restoredStatus = resolutionMetadata.membershipBefore.status;
        const compensatingAction =
          compensatingAuditActionForStatus(restoredStatus);

        const restore = membershipBeforeToRestore(
          resolutionMetadata.membershipBefore,
        );
        const restoreResult =
          restore.kind === "exit"
            ? await writeMembershipExit(tx, currentMembership!, restore.exit)
            : await writeMembershipLeavingActive(
                tx,
                currentMembership!,
                restore.data,
              );
        if (restoreResult.kind !== "written") {
          return { kind: "membership_diverged" as const };
        }
        const updatedMembership = restoreResult.membership;

        if (voterRecord && compensatingAction != null) {
          await logAuditEventOrThrow(tx, {
            actor: { userId: actorUserId, userRole: actorRole },
            action: compensatingAction,
            entity: { type: "CommitteeMembership", id: updatedMembership.id },
            before: beforeSnapshot,
            after: snapshotMembershipAfter(updatedMembership),
            metadata: mergeAuditMetadata(
              {
                source: "discrepancy_undo",
                ...supersededExitReportMetadata(restoreResult),
              },
              buildMembershipAuditSubject({
                voterRecord,
                committee: discrepancy.committee,
                term: discrepancy.committee.term,
                seatNumber: updatedMembership.seatNumber,
              }),
            ),
          });
        }
      }

      // The member is off the seat the accept activated them in: take back the
      // petitioned mark if that accept set it.
      const acceptSeatNumber = resolutionMetadata.membershipAfter.seatNumber;
      if (acceptSeatNumber != null) {
        seatPetitioned = await acceptMarkedSeatPetitioned(
          tx,
          VRCNUM,
          resolutionMetadata,
        );
        seatPetitionedCleared =
          seatPetitioned &&
          (await clearSeatPetitionedByUndoneAccept(tx, {
            committeeListId: discrepancy.committeeId,
            termId: discrepancy.committee.termId,
            seatNumber: acceptSeatNumber,
          }));
      }
    }

    if (
      resolutionMetadata.addressBefore !== undefined &&
      resolutionMetadata.addressAfter != null
    ) {
      await tx.$queryRaw`
        SELECT "VRCNUM"
        FROM "VoterRecord"
        WHERE "VRCNUM" = ${VRCNUM}
        FOR UPDATE
      `;

      const voter = await tx.voterRecord.findUnique({
        where: { VRCNUM },
        select: { addressForCommittee: true },
      });

      if (voter?.addressForCommittee === resolutionMetadata.addressAfter) {
        await tx.voterRecord.update({
          where: { VRCNUM },
          data: { addressForCommittee: resolutionMetadata.addressBefore },
        });
      } else {
        addressRestoreSkipped = true;
      }
    }

    const priorDecisionMetadata = buildDecisionMetadata({
      VRCNUM,
      committeeId: discrepancy.committeeId,
      termId: discrepancy.committee.termId,
      discrepancy: discrepancy.discrepancy,
      resolution: discrepancy.resolution,
      resolutionMetadata,
    });

    const undoMetadata: DiscrepancyDecisionMetadata = {
      ...priorDecisionMetadata,
      addressRestoreSkipped,
      ...(seatPetitioned !== undefined
        ? { seatPetitioned, seatPetitionedCleared }
        : {}),
    };

    const resolvedSnapshot = {
      resolvedAt: discrepancy.resolvedAt.toISOString(),
      resolvedBy: discrepancy.resolvedBy,
      resolution: discrepancy.resolution,
      resolutionMetadata,
    };

    await logAuditEventOrThrow(tx, {
      actor: { userId: actorUserId, userRole: actorRole },
      action: "DISCREPANCY_UNDONE",
      entity: { type: "CommitteeUploadDiscrepancy", id: discrepancy.id },
      before: resolvedSnapshot,
      after: null,
      metadata: {
        ...undoMetadata,
        undoneAt: new Date().toISOString(),
        undoneBy: actorUserId,
      },
    });

    await tx.committeeUploadDiscrepancy.update({
      where: { id: discrepancy.id },
      data: {
        resolvedAt: null,
        resolvedBy: null,
        resolution: null,
        resolutionMetadata: Prisma.JsonNull,
      },
    });

    return { kind: "success" as const, addressRestoreSkipped };
  });

  if (result.kind === "not_found") {
    return NextResponse.json(
      { error: "Discrepancy not found" },
      { status: 404 },
    );
  }

  if (result.kind === "not_resolved") {
    return NextResponse.json(
      { error: "Discrepancy is not resolved", reason: "not_resolved" },
      { status: 409 },
    );
  }

  if (result.kind === "membership_diverged") {
    return NextResponse.json(
      {
        error: "Committee membership changed since resolve",
        reason: "membership_diverged",
      },
      { status: 409 },
    );
  }

  return NextResponse.json(
    {
      success: true,
      ...(result.addressRestoreSkipped ? { addressRestoreSkipped: true } : {}),
    },
    { status: 200 },
  );
}

export const POST = withPrivilege(
  PrivilegeLevel.Admin,
  undoCommitteeDiscrepancyHandler,
);
