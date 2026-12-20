/**
 * POST /api/committee/requestAdd — a Leader (RequestAccess and above) submits
 * a candidate for Admin review: a SUBMITTED membership.
 *
 * With `removeMemberId` it is a replacement (ticket 09): the Submission plus an
 * Exit Report on the member being replaced, filed in one transaction, with the
 * outgoing row's `replacementMembershipId` pointing at the candidate. The
 * outgoing member's exit comes in `exitReport`. If they already have a pending
 * report, the request names it (`existingExitReportedAt`, the report the
 * Leader saw) and the replacement pairs with it rather than filing a second;
 * `exitReport` alongside rewrites its fields. Both writes are conditional on
 * the report the Leader saw (409 otherwise).
 *
 * The candidate's own row is read outside the transaction too, so reusing it
 * is conditional on the status and `submittedAt` read, and creating it treats
 * a unique-key collision (a concurrent submission) as a 409, not a retry.
 */
import prisma from "~/lib/prisma";
import { type NextRequest, NextResponse } from "next/server";
import { Prisma, PrivilegeLevel } from "@prisma/client";
import { committeeRequestDataSchema } from "~/lib/validations/committee";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { validateRequest } from "~/app/api/lib/validateRequest";
import { toDbSentinelValue } from "@voter-file-tool/shared-validators";
import {
  getActiveTermId,
  getUserJurisdictions,
  committeeMatchesJurisdictions,
} from "~/app/api/lib/committeeValidation";
import type { Session } from "next-auth";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import { CLEARED_LETTER_FIELDS } from "~/lib/resignationLetter";
import { validateEligibility } from "~/lib/eligibility";
import { formatInstantDateForDisplay } from "~/lib/dateUtils";
import {
  buildMembershipAuditSubject,
  mergeAuditMetadata,
} from "~/lib/auditMembershipSubject";
import {
  OutgoingMemberChanged,
  fileOutgoingExit,
  findOutgoingMember,
  outgoingMemberProblem,
} from "~/app/api/lib/replacementExitReport";
import { MEMBER_CHANGED_MESSAGE } from "~/app/api/lib/exitReportAccess";

/**
 * The candidate's row changed between the route's read and its write: a
 * concurrent Admin decision on the reused row, or a concurrent submission that
 * created it first. Rolls the transaction back; the route answers 409.
 */
class CandidateChanged extends Error {}

const CANDIDATE_CHANGED_MESSAGE = "This candidate changed, refresh.";

/** 409 when the request conflicts with a pending submission or pairing. */
function conflict(error: string) {
  return NextResponse.json({ success: false, error }, { status: 409 });
}

async function requestAddHandler(req: NextRequest, session: Session) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      {
        error: "Invalid JSON format",
        success: false,
        details: "Request body must be valid JSON",
      },
      { status: 400 },
    );
  }

  const validation = validateRequest(body, committeeRequestDataSchema);

  if (!validation.success) {
    return validation.response;
  }

  const {
    cityTown,
    legDistrict,
    electionDistrict,
    addMemberId,
    removeMemberId,
    requestNotes,
    exitReport,
    existingExitReportedAt,
    forceAdd,
    overrideReason,
    email,
    phone,
  } = validation.data;

  if (!session.user?.id) {
    return NextResponse.json(
      { success: false, error: "Authentication required" },
      { status: 401 },
    );
  }
  const userId = session.user.id;
  const userRole = session.user.privilegeLevel;
  const isAdmin = userRole === PrivilegeLevel.Admin;
  const eligibilityOptions =
    isAdmin && forceAdd
      ? { forceAdd: true, overrideReason: overrideReason ?? "" }
      : undefined;

  // SRS 1.2: addMemberId is required for the new CommitteeMembership flow.
  // Remove-only requests are an admin action; leaders should contact an admin.
  if (!addMemberId) {
    return NextResponse.json(
      {
        success: false,
        error:
          "An add member ID is required. To remove a committee member, please contact your administrator.",
      },
      { status: 422 },
    );
  }

  let legDistrictForDb;
  try {
    legDistrictForDb = toDbSentinelValue(legDistrict);
  } catch {
    return NextResponse.json(
      {
        error: "Invalid legDistrict value",
        success: false,
        details: "legDistrict conversion failed",
      },
      { status: 422 },
    );
  }

  const sanitizedAddMemberId = addMemberId.trim();
  const outgoingVoterId = removeMemberId?.trim();
  if (outgoingVoterId === sanitizedAddMemberId) {
    return NextResponse.json(
      { success: false, error: "A member can't replace themselves" },
      { status: 422 },
    );
  }

  try {
    const activeTermId = await getActiveTermId();

    const committeeRequested = await prisma.committeeList.findUnique({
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

    if (!committeeRequested) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Committee not found. Ensure you are submitting to the active term.",
        },
        { status: 404 },
      );
    }

    // SRS 3.1 — Leader may only submit to committees in their jurisdictions
    if (userRole === PrivilegeLevel.Leader) {
      const jurisdictions = await getUserJurisdictions(
        userId,
        activeTermId,
        PrivilegeLevel.Leader,
      );
      if (
        !committeeMatchesJurisdictions(
          committeeRequested.cityTown,
          committeeRequested.legDistrict,
          jurisdictions ?? [],
        )
      ) {
        return NextResponse.json(
          {
            success: false,
            error: "You do not have jurisdiction access for this committee",
          },
          { status: 403 },
        );
      }
    }

    // An existing membership is resubmitted below, unless it is still pending.
    // Two simultaneous first submits both find nothing; the unique key rejects
    // the second create, which answers 409 (CandidateChanged).
    const existing = await prisma.committeeMembership.findUnique({
      where: {
        voterRecordId_committeeListId_termId: {
          voterRecordId: sanitizedAddMemberId,
          committeeListId: committeeRequested.id,
          termId: activeTermId,
        },
      },
    });

    // A duplicate is a conflict, not a success: nothing new is stored. Checked
    // before eligibility so the caller hears about the existing request.
    if (existing?.status === "SUBMITTED") {
      // Same date the Pending tab shows for this submission.
      const submitted = formatInstantDateForDisplay(existing.submittedAt);
      return NextResponse.json(
        {
          success: false,
          error: `Already pending for this committee: submitted ${submitted}, waiting for an Admin to review it.`,
        },
        { status: 409 },
      );
    }

    // A replacement's outgoing member, ACTIVE here. Checked before eligibility,
    // whose capacity rule leaves them out.
    const outgoing = outgoingVoterId
      ? await findOutgoingMember(
          outgoingVoterId,
          committeeRequested.id,
          activeTermId,
        )
      : null;

    if (outgoingVoterId) {
      const problem = outgoingMemberProblem(outgoing, {
        exitReport,
        existingExitReportedAt,
      });
      if (problem) {
        return NextResponse.json(
          { success: false, error: problem.error },
          { status: problem.status },
        );
      }
    }

    const eligibility = await validateEligibility(
      sanitizedAddMemberId,
      committeeRequested.id,
      activeTermId,
      outgoing?.id ?? null,
      eligibilityOptions,
    );

    if (eligibility.validationError) {
      return NextResponse.json(
        {
          success: false,
          error: eligibility.validationError,
        },
        { status: 422 },
      );
    }

    if (!eligibility.eligible) {
      return NextResponse.json(
        {
          success: false,
          error: "INELIGIBLE",
          reasons: eligibility.hardStops,
        },
        { status: 422 },
      );
    }

    // SRS §2.2 — Persist warning snapshot and include in audit
    const eligibilityWarnings = eligibility.warnings;
    const requestMetadata = {
      ...(requestNotes ? { requestNotes } : {}),
      ...(email?.trim() ? { email: email.trim() } : {}),
      ...(phone?.trim() ? { phone: phone.trim() } : {}),
      ...(eligibilityWarnings.length > 0
        ? {
            eligibilityWarnings:
              eligibilityWarnings as unknown as Prisma.InputJsonValue,
          }
        : {}),
    } as Prisma.InputJsonValue;

    if (outgoing && outgoing.replacementMembershipId !== null) {
      return conflict(
        "The member being replaced is already paired with another pending candidate",
      );
    }

    if (existing?.status === "ACTIVE") {
      return NextResponse.json(
        { success: false, error: "Member is already active in this committee" },
        { status: 400 },
      );
    }

    const auditMetadata =
      eligibility.bypassedReasons?.length && eligibilityOptions?.overrideReason
        ? ({
            bypassedReasons: eligibility.bypassedReasons,
            overrideReason: eligibilityOptions.overrideReason,
          } as Record<string, unknown>)
        : undefined;
    const auditMetadataWithWarnings = {
      ...auditMetadata,
      ...(eligibilityWarnings.length > 0 ? { eligibilityWarnings } : {}),
      // Committee History names the member a submission would replace from
      // here (the Submission itself no longer carries it).
      ...(outgoing ? { removeMemberId: outgoing.voterRecordId } : {}),
    };

    const voterRecord = await prisma.voterRecord.findUnique({
      where: { VRCNUM: sanitizedAddMemberId },
      select: {
        VRCNUM: true,
        firstName: true,
        middleInitial: true,
        lastName: true,
      },
    });

    if (!voterRecord) {
      return NextResponse.json(
        { success: false, error: "Member not found" },
        { status: 404 },
      );
    }

    const membershipSubject = buildMembershipAuditSubject({
      voterRecord,
      committee: committeeRequested,
      term: committeeRequested.term,
      seatNumber: null,
    });
    const auditMetadataWithSubject = mergeAuditMetadata(
      Object.keys(auditMetadataWithWarnings).length > 0
        ? auditMetadataWithWarnings
        : undefined,
      membershipSubject,
    );

    /** The outgoing half, in the Submission's transaction; a lost race rolls it back. */
    const replaceOutgoing = async (
      tx: Prisma.TransactionClient,
      candidateId: string,
    ) => {
      if (!outgoing) return;
      await fileOutgoingExit(tx, {
        outgoing,
        candidateId,
        exitReport,
        actor: { userId, privilegeLevel: userRole },
        committee: committeeRequested,
      });
    };

    if (existing) {
      await prisma.$transaction(async (tx) => {
        // `existing` was read outside this transaction. The write is
        // conditional on what was read, so a concurrent Admin decision (or
        // another resubmit) isn't silently reverted to SUBMITTED.
        const { count } = await tx.committeeMembership.updateMany({
          where: {
            id: existing.id,
            status: existing.status,
            submittedAt: existing.submittedAt,
          },
          data: {
            status: "SUBMITTED",
            submittedAt: new Date(),
            submittedById: userId,
            membershipType: null,
            seatNumber: null,
            activatedAt: null,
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
            // Rebuild metadata from the current request intent.
            submissionMetadata: requestMetadata,
          },
        });
        // No pairing can point at the reused row: it isn't SUBMITTED, and
        // every write out of SUBMITTED unpaired it
        // (`writeMembershipLeavingSubmitted`).
        if (count === 0) throw new CandidateChanged();

        await logAuditEventOrThrow(tx, {
          actor: { userId, userRole },
          action: "MEMBER_SUBMITTED",
          entity: { type: "CommitteeMembership", id: existing.id },
          before: { status: existing.status },
          after: { status: "SUBMITTED" },
          metadata: auditMetadataWithSubject as
            | Prisma.InputJsonValue
            | undefined,
        });
        await replaceOutgoing(tx, existing.id);
      });

      return NextResponse.json(
        {
          success: true,
          message: "Request created",
          ...(eligibilityWarnings.length > 0
            ? { warnings: eligibilityWarnings } : {}),
        },
        { status: 201 },
      );
    }

    // Create CommitteeMembership with status=SUBMITTED
    await prisma.$transaction(async (tx) => {
      const newMembership = await tx.committeeMembership
        .create({
          data: {
            voterRecordId: sanitizedAddMemberId,
            committeeListId: committeeRequested.id,
            termId: activeTermId,
            status: "SUBMITTED",
            submittedById: userId,
            submissionMetadata: requestMetadata,
          },
        })
        .catch((error: unknown) => {
          // A concurrent submission created the candidate's row after our
          // read. Not treated as idempotent: it may be a different request
          // (a plain add vs a replacement), so the Leader refreshes.
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002"
          ) {
            throw new CandidateChanged();
          }
          throw error;
        });

      await logAuditEventOrThrow(tx, {
        actor: { userId, userRole },
        action: "MEMBER_SUBMITTED",
        entity: { type: "CommitteeMembership", id: newMembership.id },
        before: null,
        after: { status: "SUBMITTED" },
        metadata: auditMetadataWithSubject as Prisma.InputJsonValue | undefined,
      });
      await replaceOutgoing(tx, newMembership.id);
    });

    return NextResponse.json(
      {
        success: true,
        message: "Request created",
        ...(eligibilityWarnings.length > 0 ? { warnings: eligibilityWarnings } : {}),
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof OutgoingMemberChanged) {
      return conflict(MEMBER_CHANGED_MESSAGE);
    }
    if (error instanceof CandidateChanged) {
      return conflict(CANDIDATE_CHANGED_MESSAGE);
    }
    console.error(error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 },
    );
  }
}

export const POST = withPrivilege(
  PrivilegeLevel.RequestAccess,
  requestAddHandler,
);
