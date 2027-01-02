import prisma from "~/lib/prisma";
import { type NextRequest, NextResponse } from "next/server";
import { type CommitteeMembership, Prisma, PrivilegeLevel } from "@prisma/client";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { committeeDataSchema } from "~/lib/validations/committee";
import { pendingSubmissionMetadataSchema } from "~/app/api/lib/committeeDetail";
import { CLEARED_CYCLE_FIELDS } from "~/app/api/lib/membershipExit";
import { meetingRecordExists } from "~/app/api/lib/meetingRecords";
import { toDbSentinelValue } from "@voter-file-tool/shared-validators";
import {
  ACTIVE_MEMBERSHIP_STATUS,
  getActiveTermId,
  getGovernanceConfig,
  isActiveMembershipPerTermConflict,
  isCommitteeAtCapacity,
  isVoterActiveInAnotherCommittee,
} from "~/app/api/lib/committeeValidation";
import {
  activateMembershipInSeat,
  ensureSeatsExist,
  seatActivationAuditMetadata,
} from "~/app/api/lib/seatUtils";
import type { Session } from "next-auth";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import {
  type IneligibilityReason,
  validateEligibility,
} from "~/lib/eligibility";
import {
  buildMembershipAuditSubject,
  mergeAuditMetadata,
} from "~/lib/auditMembershipSubject";
import { HttpError, prismaErrorCode, readJson } from "~/app/api/lib/routeErrors";
import { VOTER_NAME_SELECT } from "~/lib/personName";

function ineligible(reasons: IneligibilityReason[]): HttpError {
  return new HttpError(422, "INELIGIBLE", { reasons });
}

/**
 * What the Leader entered on a Submission that is still pending; nothing for any other row.
 * The row is the only place their note is stored, so dropping it here would lose it for good.
 */
function pendingSubmissionDetails(
  row: Pick<CommitteeMembership, "status" | "submissionMetadata"> | null,
): { requestNotes?: string; email?: string; phone?: string } {
  if (row?.status !== "SUBMITTED") return {};
  const { requestNotes, email, phone } = pendingSubmissionMetadataSchema.parse(
    row.submissionMetadata ?? {},
  );
  return {
    ...(requestNotes ? { requestNotes } : {}),
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
  };
}

async function addCommitteeHandler(req: NextRequest, session: Session) {
  const {
    cityTown,
    legDistrict,
    electionDistrict,
    memberId,
    membershipType = "APPOINTED",
    meetingRecordId,
    forceAdd,
    overrideReason,
    email,
    phone,
  } = await readJson(req, committeeDataSchema);

  // SRS 2.1a — store in submissionMetadata only; never write to VoterRecord
  // SRS §2.2 — eligibilityWarnings merged after validation (below)
  const submissionMetadata: Record<string, string> = {};
  if (email?.trim()) submissionMetadata.email = email.trim();
  if (phone?.trim()) submissionMetadata.phone = phone.trim();

  if (!session.user?.id) {
    return NextResponse.json(
      { error: "Authentication required" },
      { status: 401 },
    );
  }
  const userId = session.user.id;
  const userRole = session.user.privilegeLevel;

  // Petitioned members are seated by the primary, not by a meeting.
  if (meetingRecordId && membershipType === "PETITIONED") {
    return NextResponse.json(
      {
        error: "Petitioned members aren't seated at a meeting.",
        fieldErrors: {
          meetingRecordId: ["Petitioned members aren't seated at a meeting."],
        },
      },
      { status: 422 },
    );
  }

  const legDistrictForDb = toDbSentinelValue(legDistrict);
  const isAdmin = userRole === PrivilegeLevel.Admin;
  const eligibilityOptions =
    isAdmin && forceAdd
      ? { forceAdd: true, overrideReason: overrideReason ?? "" }
      : undefined;

  if (meetingRecordId) {
    if (!(await meetingRecordExists(meetingRecordId))) {
      return NextResponse.json(
        {
          error: "This meeting record no longer exists.",
          fieldErrors: {
            meetingRecordId: [
              "This meeting record no longer exists. Choose another meeting, or No meeting.",
            ],
          },
        },
        { status: 422 },
      );
    }
  }

  const activeTermId = await getActiveTermId();
  const config = await getGovernanceConfig();

  const voterRecord = await prisma.voterRecord.findUnique({
    where: { VRCNUM: memberId },
    select: VOTER_NAME_SELECT,
  });

  const outcome = await prisma
    .$transaction(async (tx) => {
      // Create the committee in this transaction, so a refused add (any throw below)
      // rolls it back. A concurrent add of the same new committee waits here for this
      // one to commit, then finds the row: no duplicate-key error.
      await tx.committeeList.createMany({
        data: [
          {
            cityTown,
            legDistrict: legDistrictForDb,
            electionDistrict,
            termId: activeTermId,
          },
        ],
        skipDuplicates: true,
      });
      const committee = await tx.committeeList.findUniqueOrThrow({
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

      // Lock committee row for atomic capacity+seat assignment (1.R.7).
      await tx.$queryRaw`
        SELECT id
        FROM "CommitteeList"
        WHERE id = ${committee.id}
        FOR UPDATE
      `;

      // Read through tx: a committee created above isn't committed yet.
      const eligibility = await validateEligibility(
        memberId,
        committee.id,
        activeTermId,
        null,
        { ...eligibilityOptions, prefetched: { config }, db: tx },
      );

      if (eligibility.validationError) {
        throw new HttpError(422, eligibility.validationError);
      }

      if (!eligibility.eligible) {
        throw ineligible(eligibility.hardStops);
      }

      if (!voterRecord) {
        throw new HttpError(404, "Member not found");
      }

      // SRS §2.2 — Persist warning snapshot and include in audit
      const eligibilityWarnings = eligibility.warnings;
      const auditMetadata =
        eligibility.bypassedReasons?.length &&
        eligibilityOptions?.overrideReason
          ? {
              bypassedReasons: eligibility.bypassedReasons,
              overrideReason: eligibilityOptions.overrideReason,
            }
          : undefined;
      const auditMetadataWithWarnings =
        eligibilityWarnings.length > 0
          ? { ...auditMetadata, eligibilityWarnings }
          : auditMetadata;
      const auditMetadataWithMeeting = meetingRecordId
        ? { ...auditMetadataWithWarnings, meetingRecordId }
        : auditMetadataWithWarnings;

      await ensureSeatsExist(committee.id, activeTermId, {
        tx,
        maxSeats: config.maxSeatsPerLted,
      });

      // Check for existing CommitteeMembership (idempotent — any non-terminal status)
      const readExisting = () =>
        tx.committeeMembership.findUnique({
          where: {
            voterRecordId_committeeListId_termId: {
              voterRecordId: memberId,
              committeeListId: committee.id,
              termId: activeTermId,
            },
          },
        });
      let existingMembership = await readExisting();

      // Only a row that will be reused is locked: waiting for an ACTIVE one can deadlock
      // with a petition outcome, which locks the row before the committee.
      if (
        existingMembership &&
        existingMembership.status !== ACTIVE_MEMBERSHIP_STATUS
      ) {
        await tx.$queryRaw`
          SELECT id
          FROM "CommitteeMembership"
          WHERE id = ${existingMembership.id}
          FOR UPDATE
        `;
        // A resubmission doesn't take the committee lock, so one may have landed since the
        // first read. Writing from that read would erase its contact details.
        existingMembership = await readExisting();
      }

      if (existingMembership?.status === ACTIVE_MEMBERSHIP_STATUS) {
        return { kind: "idempotent" } as const;
      }

      const metadataForDb: Prisma.InputJsonObject = {
        ...pendingSubmissionDetails(existingMembership),
        ...submissionMetadata,
        ...(eligibilityWarnings.length > 0
          ? {
              eligibilityWarnings:
                eligibilityWarnings as unknown as Prisma.InputJsonValue,
            }
          : {}),
      };
      const hasMetadata = Object.keys(metadataForDb).length > 0;

      // SRS §7.1: Reject if voter is already ACTIVE in another committee for this term
      if (
        await isVoterActiveInAnotherCommittee(
          memberId,
          committee.id,
          activeTermId,
          tx,
        )
      ) {
        throw ineligible(["ALREADY_IN_ANOTHER_COMMITTEE"]);
      }

      // SRS §7.1: Capacity check — count ACTIVE CommitteeMembership records for this committee+term
      if (
        await isCommitteeAtCapacity(
          committee.id,
          activeTermId,
          config.maxSeatsPerLted,
          null,
          tx,
        )
      ) {
        throw ineligible(["CAPACITY"]);
      }

      // Write the membership ACTIVE (admin direct-add): reactivate a previously
      // non-active row, or create one. The helper picks the seat. A pending
      // replacement candidate added directly is an add: the outgoing member's
      // report stays pending, unpaired.
      const seat = {
        committeeListId: committee.id,
        termId: activeTermId,
        maxSeats: config.maxSeatsPerLted,
        membershipType,
      };
      const activation = await activateMembershipInSeat(
        tx,
        existingMembership
          ? {
              ...seat,
              existing: existingMembership,
              data: {
                ...CLEARED_CYCLE_FIELDS,
                activatedAt: new Date(),
                meetingRecordId: meetingRecordId ?? null,
                // `undefined` would leave the earlier cycle's metadata on the row.
                submissionMetadata: hasMetadata ? metadataForDb : Prisma.DbNull,
              },
            }
          : {
              ...seat,
              existing: null,
              data: {
                voterRecordId: memberId,
                activatedAt: new Date(),
                meetingRecordId,
                submissionMetadata: hasMetadata ? metadataForDb : undefined,
              },
            },
      );
      const { seatNumber } = activation;
      const auditMetadataWithSubject = mergeAuditMetadata(
        auditMetadataWithMeeting as Record<string, unknown> | undefined,
        buildMembershipAuditSubject({
          voterRecord,
          committee,
          term: committee.term,
          seatNumber,
        }),
      );
      await logAuditEventOrThrow(tx, {
        actor: { userId, userRole },
        action: "MEMBER_ACTIVATED",
        entity: { type: "CommitteeMembership", id: activation.membership.id },
        before: existingMembership
          ? { status: existingMembership.status }
          : null,
        after: { status: ACTIVE_MEMBERSHIP_STATUS, seatNumber },
        metadata: {
          ...auditMetadataWithSubject,
          ...seatActivationAuditMetadata(activation),
        },
      });

      return { kind: "added", warnings: eligibilityWarnings } as const;
    })
    .catch((error: unknown) => {
      if (prismaErrorCode(error) !== "P2002") throw error;
      if (isActiveMembershipPerTermConflict(error)) {
        throw ineligible(["ALREADY_IN_ANOTHER_COMMITTEE"]);
      }
      // Only the ACTIVE check inside the transaction may report "already added": any other
      // duplicate means a concurrent write won, and this add didn't happen.
      throw new HttpError(
        409,
        "The committee changed while this member was being added. Reload and try again.",
      );
    });

  if (outcome.kind === "idempotent") {
    return NextResponse.json(
      {
        success: true,
        message: "Member already active in this committee",
        idempotent: true,
      },
      { status: 200 },
    );
  }

  return NextResponse.json(
    {
      success: true,
      message: "Member added to committee",
      ...(outcome.warnings.length > 0 ? { warnings: outcome.warnings } : {}),
    },
    { status: 200 },
  );
}

export const POST = withPrivilege(PrivilegeLevel.Admin, addCommitteeHandler);
