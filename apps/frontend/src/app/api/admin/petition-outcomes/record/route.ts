/**
 * SRS 2.6 — Record petition/primary outcome for a seat (Admin-only).
 * Upserts CommitteeMembership rows per candidate and applies status/seat transitions.
 */

import prisma from "~/lib/prisma";
import { type NextRequest, NextResponse } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { validateRequest } from "~/app/api/lib/validateRequest";
import { ACTIVE_MEMBERSHIP_STATUS, getActiveTermId, isActiveMembershipPerTermConflict } from "~/app/api/lib/committeeValidation";
import {
  recordPetitionOutcomeSchema,
  type RecordPetitionOutcomeData,
} from "~/lib/validations/committee";
import type { Session } from "next-auth";
import {
  CLEARED_CYCLE_FIELDS,
  supersededExitReportMetadata,
  writeMembershipLeavingActive,
  writeMembershipLeavingSubmitted,
} from "~/app/api/lib/membershipExit";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import {
  buildMembershipAuditSubject,
  mergeAuditMetadata,
} from "~/lib/auditMembershipSubject";

type Outcome = RecordPetitionOutcomeData["candidates"][number]["outcome"];
type CanonicalPetitionStatus = "ACTIVE" | "PETITIONED_LOST" | "PETITIONED_TIE";
type AuditOutcome = "WON" | "UNOPPOSED" | "LOST" | "TIE";

const OUTCOME_ALREADY_RECORDED_ERROR =
  "Outcome already recorded for this seat; it cannot be resubmitted";

class OutcomeAlreadyRecordedError extends Error {
  constructor() {
    super(OUTCOME_ALREADY_RECORDED_ERROR);
    this.name = "OutcomeAlreadyRecordedError";
  }
}

function statusForOutcome(outcome: Outcome): CanonicalPetitionStatus {
  if (outcome === "WON_PRIMARY" || outcome === "UNOPPOSED") return "ACTIVE";
  if (outcome === "LOST_PRIMARY") return "PETITIONED_LOST";
  return "PETITIONED_TIE";
}

function auditOutcomeFor(outcome: Outcome): AuditOutcome {
  if (outcome === "WON_PRIMARY") return "WON";
  if (outcome === "UNOPPOSED") return "UNOPPOSED";
  if (outcome === "LOST_PRIMARY") return "LOST";
  return "TIE";
}

async function recordPetitionOutcomeHandler(req: NextRequest, session: Session) {
  const body = (await req.json()) as unknown;
  const validation = validateRequest(body, recordPetitionOutcomeSchema);

  if (!validation.success) {
    return validation.response;
  }

  const { committeeListId, termId: bodyTermId, seatNumber, primaryDate, candidates } =
    validation.data;

  if (!session.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;
  const userRole = session.user.privilegeLevel ?? PrivilegeLevel.Admin;

  try {
    const termId = bodyTermId ?? (await getActiveTermId());

    const seat = await prisma.seat.findUnique({
      where: {
        committeeListId_termId_seatNumber: {
          committeeListId,
          termId,
          seatNumber,
        },
      },
    });

    if (!seat) {
      return NextResponse.json(
        { error: "Seat not found for this committee and term" },
        { status: 404 },
      );
    }

    if (seat.petitionOutcomeRecordedAt !== null) {
      return NextResponse.json(
        { error: OUTCOME_ALREADY_RECORDED_ERROR },
        { status: 409 },
      );
    }

    const winnerCandidate = candidates.find(
      (c) => c.outcome === "WON_PRIMARY" || c.outcome === "UNOPPOSED",
    );
    const candidateIds = new Set(candidates.map((c) => c.voterRecordId));

    if (winnerCandidate) {
      const currentHolder = await prisma.committeeMembership.findFirst({
        where: {
          committeeListId,
          termId,
          status: "ACTIVE",
          seatNumber,
        },
        select: { voterRecordId: true },
      });
      if (
        currentHolder &&
        !candidateIds.has(currentHolder.voterRecordId)
      ) {
        return NextResponse.json(
          {
            error:
              "Seat is already occupied by another member; resolve before recording petition outcome",
          },
          { status: 409 },
        );
      }
    }

    const primaryDateObj = new Date(primaryDate);

    const [committeeList, candidateVoters] = await Promise.all([
      prisma.committeeList.findUnique({
        where: { id: committeeListId },
        select: {
          id: true,
          cityTown: true,
          legDistrict: true,
          electionDistrict: true,
          term: { select: { id: true, label: true } },
        },
      }),
      prisma.voterRecord.findMany({
        where: { VRCNUM: { in: candidates.map((c) => c.voterRecordId) } },
        select: {
          VRCNUM: true,
          firstName: true,
          middleInitial: true,
          lastName: true,
        },
      }),
    ]);

    if (!committeeList || committeeList.term.id !== termId) {
      return NextResponse.json(
        { error: "Committee not found for this term" },
        { status: 404 },
      );
    }

    const voterById = new Map(
      candidateVoters.map((voter) => [voter.VRCNUM, voter]),
    );
    const unknownVoterIds = candidates
      .map((c) => c.voterRecordId)
      .filter((id) => !voterById.has(id));
    if (unknownVoterIds.length > 0) {
      return NextResponse.json(
        {
          error: `No voter record found for ${unknownVoterIds.join(", ")}`,
        },
        { status: 404 },
      );
    }

    const buildCandidateSubject = (
      voterRecordId: string,
      candidateSeatNumber: number | null,
    ) => {
      const voter = voterById.get(voterRecordId);
      if (!voter) {
        throw new Error(`Candidate voter not found: ${voterRecordId}`);
      }
      return buildMembershipAuditSubject({
        voterRecord: voter,
        committee: committeeList,
        term: committeeList.term,
        seatNumber: candidateSeatNumber,
      });
    };

    const recordedAt = new Date();
    // A seat is won by petition only when someone won it. An outcome with no winner (a tie)
    // still latches the seat, but leaves isPetitioned as it was (never clearing it).
    const isPetitionedAfter = winnerCandidate ? true : seat.isPetitioned;

    await prisma.$transaction(async (tx) => {
      // petitionOutcomeRecordedAt is the single-use latch. isPetitioned may already be set
      // (an imported petitioned seat), so it can't serve as one.
      const claimedSeat = await tx.seat.updateMany({
        where: { id: seat.id, petitionOutcomeRecordedAt: null },
        data: {
          petitionOutcomeRecordedAt: recordedAt,
          ...(winnerCandidate ? { isPetitioned: true } : {}),
        },
      });
      if (claimedSeat.count !== 1) {
        throw new OutcomeAlreadyRecordedError();
      }

      const candidateOutcomeAuditRows: Array<{
        membershipId: string;
        candidateVoterRecordId: string;
        seatNumber: number;
        outcome: AuditOutcome;
        voteCount: number | null;
        resultingStatus: CanonicalPetitionStatus;
        activated: boolean;
        exclusionReason: "lost_primary" | "tie_primary" | null;
      }> = [];

      for (const c of candidates) {
        const status = statusForOutcome(c.outcome);
        const isWinner = status === ACTIVE_MEMBERSHIP_STATUS;
        const finalSeatNumber = isWinner ? seatNumber : null;
        const activatedAt = isWinner ? new Date() : null;
        const outcome = auditOutcomeFor(c.outcome);
        const exclusionReason =
          status === "PETITIONED_LOST"
            ? "lost_primary"
            : status === "PETITIONED_TIE"
              ? "tie_primary"
              : null;
        const afterMembershipState = { status, seatNumber: finalSeatNumber };

        const existing = await tx.committeeMembership.findUnique({
          where: {
            voterRecordId_committeeListId_termId: {
              voterRecordId: c.voterRecordId,
              committeeListId,
              termId,
            },
          },
        });

        const baseData = {
          membershipType: "PETITIONED" as const,
          petitionSeatNumber: seatNumber,
          petitionPrimaryDate: primaryDateObj,
          petitionVoteCount: c.voteCount ?? null,
          status,
          seatNumber: finalSeatNumber,
          activatedAt,
        };

        if (existing) {
          const beforeStatus = existing.status;
          const beforeMembershipState = {
            status: existing.status,
            seatNumber: existing.seatNumber,
          };
          // An incumbent who loses leaves ACTIVE: that write must clear a
          // pending Exit Report (ADR 0002), and the audit records it.
          let supersededExitReport: Record<string, unknown> = {};
          if (
            existing.status === ACTIVE_MEMBERSHIP_STATUS &&
            status !== ACTIVE_MEMBERSHIP_STATUS
          ) {
            const result = await writeMembershipLeavingActive(
              tx,
              existing,
              baseData,
            );
            if (result.kind !== "written") {
              throw new Error(
                `Membership ${existing.id} left ACTIVE while recording the petition outcome`,
              );
            }
            supersededExitReport = supersededExitReportMetadata(result);
          } else if (existing.status !== ACTIVE_MEMBERSHIP_STATUS) {
            // A pending replacement candidate who wins, loses or ties is
            // unpaired: the outgoing member's report stays pending as an
            // ordinary report (ticket 09). Any other non-ACTIVE row (resigned,
            // removed, rejected, an earlier petition) starts a new cycle, so
            // the earlier one's exit, confirmation, meeting and letter go.
            await writeMembershipLeavingSubmitted(tx, existing, {
              ...(existing.status === "SUBMITTED" ? {} : CLEARED_CYCLE_FIELDS),
              ...baseData,
            });
          } else {
            // A re-recorded winner stays ACTIVE.
            await tx.committeeMembership.update({
              where: { id: existing.id },
              data: baseData,
            });
          }
          await logAuditEventOrThrow(
            userId,
            userRole,
            "PETITION_RECORDED",
            "CommitteeMembership",
            existing.id,
            beforeMembershipState,
            afterMembershipState,
            mergeAuditMetadata(
              {
                source: "petition_outcome",
                committeeListId,
                termId,
                candidateVoterRecordId: c.voterRecordId,
                seatNumber,
                // Per-row cycle context: the membership's petition columns are
                // overwritten by a later cycle, so History reads it from here.
                primaryDate: primaryDateObj.toISOString(),
                outcome,
                voteCount: c.voteCount ?? null,
                resultingStatus: status,
                activated: isWinner,
                exclusionReason,
                ...supersededExitReport,
              },
              buildCandidateSubject(c.voterRecordId, finalSeatNumber),
            ),
            tx,
          );
          candidateOutcomeAuditRows.push({
            membershipId: existing.id,
            candidateVoterRecordId: c.voterRecordId,
            seatNumber,
            outcome,
            voteCount: c.voteCount ?? null,
            resultingStatus: status,
            activated: isWinner,
            exclusionReason,
          });
          if (isWinner && beforeStatus !== ACTIVE_MEMBERSHIP_STATUS) {
            await logAuditEventOrThrow(
              userId,
              userRole,
              "MEMBER_ACTIVATED",
              "CommitteeMembership",
              existing.id,
              { status: beforeStatus },
              { status: ACTIVE_MEMBERSHIP_STATUS, seatNumber: finalSeatNumber },
              mergeAuditMetadata(
                {
                  source: "petition_outcome",
                  candidateVoterRecordId: c.voterRecordId,
                  petitionSeatNumber: seatNumber,
                  petitionOutcome: outcome,
                  petitionVoteCount: c.voteCount ?? null,
                },
                buildCandidateSubject(c.voterRecordId, finalSeatNumber),
              ),
              tx,
            );
          }
        } else {
          const created = await tx.committeeMembership.create({
            data: {
              voterRecordId: c.voterRecordId,
              committeeListId,
              termId,
              ...baseData,
            },
          });
          await logAuditEventOrThrow(
            userId,
            userRole,
            "PETITION_RECORDED",
            "CommitteeMembership",
            created.id,
            null,
            afterMembershipState,
            mergeAuditMetadata(
              {
                source: "petition_outcome",
                committeeListId,
                termId,
                candidateVoterRecordId: c.voterRecordId,
                seatNumber,
                // Per-row cycle context: the membership's petition columns are
                // overwritten by a later cycle, so History reads it from here.
                primaryDate: primaryDateObj.toISOString(),
                outcome,
                voteCount: c.voteCount ?? null,
                resultingStatus: status,
                activated: isWinner,
                exclusionReason,
              },
              buildCandidateSubject(c.voterRecordId, finalSeatNumber),
            ),
            tx,
          );
          candidateOutcomeAuditRows.push({
            membershipId: created.id,
            candidateVoterRecordId: c.voterRecordId,
            seatNumber,
            outcome,
            voteCount: c.voteCount ?? null,
            resultingStatus: status,
            activated: isWinner,
            exclusionReason,
          });
          if (isWinner) {
            await logAuditEventOrThrow(
              userId,
              userRole,
              "MEMBER_ACTIVATED",
              "CommitteeMembership",
              created.id,
              null,
              { status: ACTIVE_MEMBERSHIP_STATUS, seatNumber: finalSeatNumber },
              mergeAuditMetadata(
                {
                  source: "petition_outcome",
                  candidateVoterRecordId: c.voterRecordId,
                  petitionSeatNumber: seatNumber,
                  petitionOutcome: outcome,
                  petitionVoteCount: c.voteCount ?? null,
                },
                buildCandidateSubject(c.voterRecordId, finalSeatNumber),
              ),
              tx,
            );
          }
        }
      }

      await logAuditEventOrThrow(
        userId,
        userRole,
        "PETITION_RECORDED",
        "Seat",
        seat.id,
        {
          isPetitioned: seat.isPetitioned,
          petitionOutcomeRecordedAt: null,
        },
        {
          isPetitioned: isPetitionedAfter,
          petitionOutcomeRecordedAt: recordedAt.toISOString(),
        },
        {
          committeeListId,
          termId,
          seatNumber,
          primaryDate: primaryDate,
          candidateOutcomes: candidateOutcomeAuditRows,
          candidateCount: candidateOutcomeAuditRows.length,
        },
        tx,
      );
    });

    return NextResponse.json(
      { message: "Petition outcome recorded", seatNumber },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof OutcomeAlreadyRecordedError) {
      return NextResponse.json(
        { error: OUTCOME_ALREADY_RECORDED_ERROR },
        { status: 409 },
      );
    }
    if (isActiveMembershipPerTermConflict(error)) {
      return NextResponse.json(
        {
          error:
            "Candidate is already active in another committee for this term",
        },
        { status: 409 },
      );
    }
    console.error("Record petition outcome error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export const POST = withPrivilege(PrivilegeLevel.Admin, recordPetitionOutcomeHandler);
