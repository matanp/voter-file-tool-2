import prisma from "~/lib/prisma";
import { type NextRequest, NextResponse } from "next/server";
import { PrivilegeLevel, Prisma } from "@prisma/client";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { committeeDataSchema } from "~/lib/validations/committee";
import { validateRequest } from "~/app/api/lib/validateRequest";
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
import * as Sentry from "@sentry/nextjs";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import { CLEARED_LETTER_FIELDS } from "~/lib/resignationLetter";
import {
  type IneligibilityReason,
  validateEligibility,
} from "~/lib/eligibility";
import {
  buildMembershipAuditSubject,
  mergeAuditMetadata,
} from "~/lib/auditMembershipSubject";

type RefusedAddOutcome =
  | { kind: "validationError"; error: string }
  | { kind: "ineligible"; reasons: IneligibilityReason[] }
  | { kind: "memberNotFound" };

/** Thrown inside the add's transaction to roll it back (and any committee it created). */
class RefusedAdd extends Error {
  constructor(readonly outcome: RefusedAddOutcome) {
    super(outcome.kind);
  }
}

async function runRefusable<T>(
  run: () => Promise<T>,
): Promise<T | RefusedAddOutcome> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof RefusedAdd) return error.outcome;
    throw error;
  }
}

async function addCommitteeHandler(req: NextRequest, session: Session) {
  const body = (await req.json()) as unknown;
  const validation = validateRequest(body, committeeDataSchema);

  if (!validation.success) {
    return validation.response;
  }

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
  } = validation.data;

  // SRS 2.1a — store in submissionMetadata only; never write to VoterRecord
  // SRS §2.2 — eligibilityWarnings merged after validation (below)
  const submissionMetadata: Record<string, unknown> = {};
  if (email?.trim()) submissionMetadata.email = email.trim();
  if (phone?.trim()) submissionMetadata.phone = phone.trim();

  if (!session.user?.id) {
    return NextResponse.json(
      { success: false, error: "Authentication required" },
      { status: 401 },
    );
  }
  const userId = session.user.id;
  const userRole = session.user.privilegeLevel;

  // Petitioned members are seated by the primary, not by a meeting.
  if (meetingRecordId && membershipType === "PETITIONED") {
    return NextResponse.json(
      {
        success: false,
        error: "meetingRecordId is only allowed for APPOINTED members",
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

  try {
    if (meetingRecordId) {
      if (!(await meetingRecordExists(meetingRecordId))) {
        return NextResponse.json(
          {
            success: false,
            error: "Invalid meetingRecordId",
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
      select: {
        VRCNUM: true,
        firstName: true,
        middleInitial: true,
        lastName: true,
      },
    });

    const outcome = await runRefusable(() =>
      prisma.$transaction(async (tx) => {
        // Create the committee in this transaction, so a refused add rolls it back. A
        // concurrent add of the same new committee waits here for this one to commit,
        // then finds the row: no duplicate-key error.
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
          throw new RefusedAdd({
            kind: "validationError",
            error: eligibility.validationError,
          });
        }

        if (!eligibility.eligible) {
          throw new RefusedAdd({
            kind: "ineligible",
            reasons: eligibility.hardStops,
          });
        }

        if (!voterRecord) {
          throw new RefusedAdd({ kind: "memberNotFound" });
        }

        // SRS §2.2 — Persist warning snapshot and include in audit
        const eligibilityWarnings = eligibility.warnings;
        const metadataForDb: Prisma.InputJsonValue = {
          ...submissionMetadata,
          ...(eligibilityWarnings.length > 0
            ? {
                eligibilityWarnings:
                  eligibilityWarnings as unknown as Prisma.InputJsonValue,
              }
            : {}),
        };
        const metadataForDbOrUndefined =
          Object.keys(metadataForDb as Record<string, unknown>).length > 0
            ? metadataForDb
            : undefined;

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
        const existingMembership = await tx.committeeMembership.findUnique({
          where: {
            voterRecordId_committeeListId_termId: {
              voterRecordId: memberId,
              committeeListId: committee.id,
              termId: activeTermId,
            },
          },
        });

        if (existingMembership?.status === ACTIVE_MEMBERSHIP_STATUS) {
          return { kind: "idempotent" } as const;
        }

        // SRS §7.1: Reject if voter is already ACTIVE in another committee for this term
        if (
          await isVoterActiveInAnotherCommittee(
            memberId,
            committee.id,
            activeTermId,
            tx,
          )
        ) {
          throw new RefusedAdd({
            kind: "ineligible",
            reasons: ["ALREADY_IN_ANOTHER_COMMITTEE"],
          });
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
          throw new RefusedAdd({ kind: "ineligible", reasons: ["CAPACITY"] });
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
                  activatedAt: new Date(),
                  confirmedAt: null,
                  resignedAt: null,
                  removedAt: null,
                  rejectedAt: null,
                  rejectionNote: null,
                  resignationDateReceived: null,
                  resignationMethod: null,
                  removalReason: null,
                  removalNotes: null,
                  petitionVoteCount: null,
                  petitionPrimaryDate: null,
                  ...CLEARED_LETTER_FIELDS,
                  // An earlier cycle's meeting doesn't describe this activation.
                  meetingRecordId: meetingRecordId ?? null,
                  submissionMetadata: metadataForDbOrUndefined,
                },
              }
            : {
                ...seat,
                existing: null,
                data: {
                  voterRecordId: memberId,
                  activatedAt: new Date(),
                  meetingRecordId,
                  submissionMetadata: metadataForDbOrUndefined,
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
        await logAuditEventOrThrow(
          userId,
          userRole,
          "MEMBER_ACTIVATED",
          "CommitteeMembership",
          activation.membership.id,
          existingMembership ? { status: existingMembership.status } : null,
          { status: ACTIVE_MEMBERSHIP_STATUS, seatNumber },
          {
            ...auditMetadataWithSubject,
            ...seatActivationAuditMetadata(activation),
          },
          tx,
        );

        return { kind: "added", warnings: eligibilityWarnings } as const;
      }),
    );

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

    if (outcome.kind === "validationError") {
      return NextResponse.json(
        { error: outcome.error, success: false },
        { status: 422 },
      );
    }

    if (outcome.kind === "ineligible") {
      return NextResponse.json(
        { error: "INELIGIBLE", reasons: outcome.reasons, success: false },
        { status: 422 },
      );
    }

    if (outcome.kind === "memberNotFound") {
      return NextResponse.json(
        { success: false, error: "Member not found" },
        { status: 404 },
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
  } catch (error) {
    Sentry.captureException(error, {
      tags: {
        operation: "addCommittee",
        cityTown,
        legDistrict: legDistrictForDb.toString(),
        electionDistrict: electionDistrict.toString(),
        memberId,
      },
      extra: {
        requestBody: { cityTown, legDistrict, electionDistrict, memberId },
      },
    });

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2025") {
        return NextResponse.json(
          { success: false, error: "Member not found" },
          { status: 404 },
        );
      } else if (error.code === "P2002") {
        if (isActiveMembershipPerTermConflict(error)) {
          return NextResponse.json(
            {
              success: false,
              error: "INELIGIBLE",
              reasons: ["ALREADY_IN_ANOTHER_COMMITTEE"],
            },
            { status: 422 },
          );
        }
        // Only the ACTIVE check inside the transaction may report "already added": any other
        // duplicate means a concurrent write won, and this add didn't happen.
        return NextResponse.json(
          {
            success: false,
            error:
              "The committee changed while this member was being added. Reload and try again.",
          },
          { status: 409 },
        );
      }
    }

    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 },
    );
  }
}

export const POST = withPrivilege(PrivilegeLevel.Admin, addCommitteeHandler);
