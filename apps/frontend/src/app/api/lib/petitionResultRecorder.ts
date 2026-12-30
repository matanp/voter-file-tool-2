/**
 * SRS 2.6 — Records a committee's petition result, fixes its votes or date, and reopens it.
 *
 * A primary is one result for the whole committee: the Admin enters the candidates and their
 * votes, and `decidePetitionOutcomes` works out who won. Every write here locks the committee, as
 * the other paths that seat a member do, and then reads and checks everything under that lock.
 *
 * The result itself lives in the audit log: one PETITION_RECORDED row on the committee, with one
 * more per candidate holding their membership before and after. Reopening restores from those.
 */
import { createHash } from "node:crypto";
import {
  type CommitteeGovernanceConfig,
  type CommitteeMembership,
  type IneligibilityReason,
  MembershipStatus,
  type Prisma,
} from "@prisma/client";
import {
  type CalendarDate,
  calendarDateSchema,
  calendarDateToDb,
} from "@voter-file-tool/shared-validators";
import { z } from "zod";
import {
  ACTIVE_MEMBERSHIP_STATUS,
  getGovernanceConfig,
  isActiveMembershipPerTermConflict,
  isSeatTakenConflict,
} from "~/app/api/lib/committeeValidation";
import {
  CLEARED_CYCLE_FIELDS,
  correctPetitionVotes,
  restoreMembership,
  restoreReplacementPairing,
  vacateSeatsBeforeRestore,
  supersededExitReportMetadata,
  writeMembershipLeavingActive,
  writeMembershipLeavingSubmitted,
  writePetitionWinStayingActive,
} from "~/app/api/lib/membershipExit";
import {
  changedSnapshotFields,
  membershipSnapshot,
  type MembershipSnapshot,
  parseMembershipSnapshot,
} from "~/app/api/lib/membershipSnapshot";
import { HttpError } from "~/app/api/lib/routeErrors";
import { ensureSeatsExist, findPetitionersBySeat } from "~/app/api/lib/seatUtils";
import { type AuditActor, logAuditEventOrThrow } from "~/lib/auditLog";
import {
  buildMembershipAuditSubject,
  mergeAuditMetadata,
} from "~/lib/auditMembershipSubject";
import {
  decidePetitionOutcomes,
  isPetitionWin,
  PETITION_OUTCOMES,
  type PetitionOutcome,
} from "~/lib/committees/petitionResult";
import { validateEligibility } from "~/lib/eligibility";
import { personName, VOTER_NAME_SELECT } from "~/lib/personName";
import prisma from "~/lib/prisma";
import type {
  PetitionResultDetail,
  PetitionResultPreview,
  PreviewPetitionResultData,
  RecordedPetitionResult,
  RecordPetitionResultData,
  ReopenPetitionResultData,
} from "~/lib/validations/committee";

type Tx = Prisma.TransactionClient;

const RESULT_STATUS = {
  WON: "ACTIVE",
  UNOPPOSED: "ACTIVE",
  LOST: "PETITIONED_LOST",
  TIE: "PETITIONED_TIE",
} as const satisfies Record<PetitionOutcome, MembershipStatus>;

const conflict = (message: string) => new HttpError(409, message);
const isActive = (row: { status: MembershipStatus } | null | undefined) =>
  row?.status === ACTIVE_MEMBERSHIP_STATUS;

async function lockCommittee(tx: Tx, committeeListId: number): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM "CommitteeList" WHERE id = ${committeeListId} FOR NO KEY UPDATE`;
  // Exits lock only the member's row. ACTIVE rows come last, as they do for a write that takes a
  // replacement candidate and then the member they were to replace.
  await tx.$queryRaw`
    SELECT id FROM "CommitteeMembership" WHERE "committeeListId" = ${committeeListId}
    ORDER BY ("status" = 'ACTIVE'), id FOR NO KEY UPDATE`;
}

async function readCommittee(tx: Tx, committeeListId: number) {
  const committee = await tx.committeeList.findUnique({
    where: { id: committeeListId },
    select: {
      id: true,
      cityTown: true,
      legDistrict: true,
      electionDistrict: true,
      termId: true,
      term: { select: { id: true, label: true } },
      seats: { orderBy: { seatNumber: "asc" } },
      memberships: {
        where: { status: "ACTIVE" },
        orderBy: { seatNumber: "asc" },
        include: { voterRecord: { select: VOTER_NAME_SELECT } },
      },
    },
  });
  if (!committee) throw new HttpError(404, "Committee not found");
  return committee;
}
type Committee = Awaited<ReturnType<typeof readCommittee>>;

const nameOf = (row: { voterRecordId: string; voterRecord: Parameters<typeof personName>[0] }) =>
  personName(row.voterRecord, row.voterRecordId);

const recordedAtOf = (committee: Committee): Date | null =>
  committee.seats.find((s) => s.petitionOutcomeRecordedAt !== null)
    ?.petitionOutcomeRecordedAt ?? null;

// --- Recording ---------------------------------------------------------------

/** Everything read and worked out before anything is written. Writes nothing itself. */
async function planResult(
  tx: Tx,
  data: PreviewPetitionResultData,
  config: CommitteeGovernanceConfig,
) {
  const { committeeListId, candidates } = data;
  const maxSeats = config.maxSeatsPerLted;
  const committee = await readCommittee(tx, committeeListId);
  if (recordedAtOf(committee)) {
    throw conflict(
      (await readRecordedResult(tx, committee))
        ? "This committee already has a recorded result. Reopen it to enter it again."
        : NOT_READABLE,
    );
  }

  const ids = candidates.map((c) => c.voterRecordId);
  const voters = new Map(
    (
      await tx.voterRecord.findMany({
        where: { VRCNUM: { in: ids } },
        select: { ...VOTER_NAME_SELECT, party: true, electionDistrict: true },
      })
    ).map((voter) => [voter.VRCNUM, voter]),
  );
  const unknown = ids.filter((id) => !voters.has(id));
  if (unknown.length > 0) {
    throw new HttpError(404, `No voter record found for ${unknown.join(", ")}`);
  }

  const decided = decidePetitionOutcomes(
    candidates.map((c) => c.voteCount),
    maxSeats,
  );
  if (!decided) {
    throw new HttpError(
      422,
      `More than ${maxSeats} people ran, so every candidate needs a vote count.`,
    );
  }

  const existing = new Map(
    (
      await tx.committeeMembership.findMany({
        where: { committeeListId, voterRecordId: { in: ids } },
      })
    ).map((row) => [row.voterRecordId, row]),
  );
  const staying = committee.memberships.filter(
    (m) => !ids.includes(m.voterRecordId),
  );
  const needed =
    decided.outcomes.filter(isPetitionWin).length + decided.tiedSeatCount;
  if (staying.length + needed > maxSeats) {
    const names = staying
      .map((m) => (m.seatNumber === null ? nameOf(m) : `${nameOf(m)} (seat ${m.seatNumber})`))
      .join(", ");
    throw conflict(
      `This result fills ${needed} of ${maxSeats} seats, but these members aren't in it: ${names}. Add them as candidates if they ran, or record that they left, then try again.`,
    );
  }

  // Winners who already sit here keep their seats. The rest take free ones, seats already marked
  // petitioned first, so that a vacant petitioned seat isn't counted on top of a newly marked one.
  const taken = new Set(staying.map((m) => m.seatNumber));
  candidates.forEach((c, i) => {
    const row = existing.get(c.voterRecordId);
    if (isPetitionWin(decided.outcomes[i]!) && isActive(row)) {
      taken.add(row!.seatNumber);
    }
  });
  const marked = new Set(
    committee.seats.filter((s) => s.isPetitioned).map((s) => s.seatNumber),
  );
  const free = Array.from({ length: maxSeats }, (_, i) => i + 1)
    .filter((n) => !taken.has(n))
    .sort((a, b) => Number(marked.has(b)) - Number(marked.has(a)) || a - b);

  const entries = [];
  for (const [i, candidate] of candidates.entries()) {
    const voter = voters.get(candidate.voterRecordId)!;
    const row = existing.get(candidate.voterRecordId) ?? null;
    const outcome = decided.outcomes[i]!;
    const won = isPetitionWin(outcome);
    let overridable: IneligibilityReason[] = [];
    let blocked: IneligibilityReason[] = [];
    // The eligibility scan already watches members who sit here, so only new ones are checked.
    if (won && !isActive(row)) {
      const { hardStops } = await validateEligibility(
        voter.VRCNUM,
        committeeListId,
        committee.termId,
        null,
        { db: tx, prefetched: { config } },
      );
      const fixed = (reason: IneligibilityReason) =>
        reason === "ALREADY_IN_ANOTHER_COMMITTEE" ||
        config.nonOverridableIneligibilityReasons.includes(reason);
      // Room was checked above for the whole result; this check sees one member at a time.
      const stops = hardStops.filter((reason) => reason !== "CAPACITY");
      blocked = stops.filter(fixed);
      overridable = stops.filter((reason) => !fixed(reason));
    }
    entries.push({
      voter,
      name: personName(voter, voter.VRCNUM),
      voteCount: candidate.voteCount ?? null,
      existing: row,
      outcome,
      won,
      seatNumber: !won
        ? null
        : isActive(row) && row!.seatNumber !== null
          ? row!.seatNumber
          : free.shift()!,
      overridable,
      blocked,
    });
  }
  const tiedSeats = free.slice(0, decided.tiedSeatCount).sort((a, b) => a - b);

  // One petition win marks one seat. A winner given a newly marked seat brings along the mark of
  // the seat they petitioned for before, unless someone who isn't a winner here did too.
  const decidedSeats = new Set([...entries.map((e) => e.seatNumber), ...tiedSeats]);
  const petitioners = await findPetitionersBySeat(tx, committeeListId);
  const winners = new Set(entries.flatMap((e) => (e.won && e.existing ? e.existing.id : [])));
  const unmarkedSeats: number[] = [];
  for (const { existing: row, won, seatNumber } of entries) {
    if (!won || !row || marked.has(seatNumber!)) continue;
    const earlier = [...marked].find((n) => {
      const ids = petitioners.get(n);
      return (
        ids?.has(row.id) &&
        [...ids].every((id) => winners.has(id)) &&
        !decidedSeats.has(n) &&
        !unmarkedSeats.includes(n)
      );
    });
    if (earlier !== undefined) unmarkedSeats.push(earlier);
  }
  unmarkedSeats.sort((a, b) => a - b);

  const effects = {
    candidates: entries.map((e) => ({
      voterRecordId: e.voter.VRCNUM,
      name: e.name,
      party: e.voter.party,
      electionDistrict: e.voter.electionDistrict,
      voteCount: e.voteCount,
      outcome: e.outcome,
      current: e.existing && {
        status: e.existing.status,
        seatNumber: e.existing.seatNumber,
      },
      seatNumber: e.seatNumber,
      overridable: e.overridable,
      blocked: e.blocked,
    })),
    tiedSeats,
    unmarkedSeats,
    staying: staying.map((m) => ({ name: nameOf(m), seatNumber: m.seatNumber })),
  };
  const previewToken = createHash("sha256")
    .update(
      JSON.stringify([
        effects,
        data.primaryDate,
        staying.map((m) => m.id),
        entries.map((e) => e.existing && membershipSnapshot(e.existing)),
      ]),
    )
    .digest("hex");
  const preview: PetitionResultPreview = { previewToken, ...effects };
  return { committee, entries, tiedSeats, unmarkedSeats, preview };
}
type ResultPlan = Awaited<ReturnType<typeof planResult>>;

export async function previewPetitionResult(
  data: PreviewPetitionResultData,
): Promise<PetitionResultPreview> {
  const config = await getGovernanceConfig();
  return (await planResult(prisma, data, config)).preview;
}

export async function recordPetitionResult(
  actor: AuditActor,
  data: RecordPetitionResultData,
): Promise<void> {
  const config = await getGovernanceConfig();
  try {
    await prisma.$transaction(async (tx) => {
      await lockCommittee(tx, data.committeeListId);
      const plan = await planResult(tx, data, config);
      if (plan.preview.previewToken !== data.previewToken) {
        throw conflict(
          "This committee changed after you checked the result. Check it again before recording.",
        );
      }
      const reasons = new Map(
        data.candidates.map((c) => [c.voterRecordId, c.overrideReason]),
      );
      for (const { voter, name, blocked, overridable } of plan.entries) {
        if (blocked.length > 0) {
          throw new HttpError(422, `${name} can't be seated on this committee.`, {
            reasons: blocked,
          });
        }
        if (overridable.length > 0 && !reasons.get(voter.VRCNUM)) {
          throw new HttpError(422, `Say why ${name} should be seated.`, {
            reasons: overridable,
          });
        }
      }
      await writeResult(tx, actor, data.primaryDate, plan, reasons, config.maxSeatsPerLted);
    });
  } catch (error) {
    if (isActiveMembershipPerTermConflict(error)) {
      throw conflict("A winner is already active in another committee for this term.");
    }
    if (isSeatTakenConflict(error)) {
      throw conflict("Someone else was just given one of these seats. Check the result again.");
    }
    throw error;
  }
}

async function writeResult(
  tx: Tx,
  actor: AuditActor,
  primaryDate: CalendarDate,
  { committee, entries, tiedSeats, unmarkedSeats }: ResultPlan,
  reasons: ReadonlyMap<string, string | undefined>,
  seatCount: number,
): Promise<void> {
  const { id: committeeListId, termId } = committee;
  const recordedAt = new Date();
  await ensureSeatsExist(committeeListId, termId, { tx, maxSeats: seatCount });

  const decidedSeats = [
    ...entries.flatMap((e) => e.seatNumber ?? []),
    ...tiedSeats,
  ].sort((a, b) => a - b);
  await tx.seat.updateMany({
    where: { committeeListId, termId, seatNumber: { in: decidedSeats } },
    data: { petitionOutcomeRecordedAt: recordedAt, isPetitioned: true },
  });
  await tx.seat.updateMany({
    where: { committeeListId, termId, seatNumber: { in: unmarkedSeats } },
    data: { isPetitioned: false },
  });

  const candidateOutcomes: RecordedResult["candidateOutcomes"] = [];
  // Whoever leaves a seat goes first: the database allows one ACTIVE member per seat. Members who
  // stay go last: writing a replacement candidate also changes the row of the member they were to
  // replace, and each audit row has to hold the member's final state for a reopen to match it.
  const turn = (e: (typeof entries)[number]) =>
    !e.won ? 0 : isActive(e.existing) ? 2 : 1;
  const ordered = [...entries].sort((a, b) => turn(a) - turn(b));
  for (const { voter, voteCount, existing, outcome, won, seatNumber, overridable } of ordered) {
    const status = RESULT_STATUS[outcome];
    const petition = {
      membershipType: "PETITIONED" as const,
      seatNumber,
      petitionSeatNumber: seatNumber,
      petitionPrimaryDate: calendarDateToDb(primaryDate),
      petitionVoteCount: voteCount,
    };

    let after: CommitteeMembership;
    let extra: Record<string, unknown> = {};
    if (!existing) {
      after = await tx.committeeMembership.create({
        data: {
          voterRecordId: voter.VRCNUM,
          committeeListId,
          termId,
          ...petition,
          status,
          activatedAt: won ? recordedAt : null,
        },
      });
    } else if (isActive(existing) && won) {
      // activatedAt stays: they were already a member.
      after = await writePetitionWinStayingActive(tx, existing.id, petition);
    } else if (isActive(existing)) {
      const result = await writeMembershipLeavingActive(tx, existing, {
        ...CLEARED_CYCLE_FIELDS,
        ...petition,
        status,
      });
      if (result.kind !== "written") {
        throw new Error(`Membership ${existing.id} left ACTIVE under its lock`);
      }
      after = result.membership;
      extra = supersededExitReportMetadata(result);
    } else {
      // A pending replacement candidate is unpaired: the outgoing member's report stays pending
      // as an ordinary one. Any other row starts a new cycle, without the earlier one's details.
      const left = await writeMembershipLeavingSubmitted(tx, existing, {
        ...(existing.status === "SUBMITTED" ? {} : CLEARED_CYCLE_FIELDS),
        ...petition,
        status,
        activatedAt: won ? recordedAt : null,
      });
      after = left.membership;
      if (left.unpairedReport?.exitReportedAt) {
        extra = {
          unpairedReport: {
            membershipId: left.unpairedReport.id,
            reportedAt: left.unpairedReport.exitReportedAt.toISOString(),
          },
        };
      }
    }

    const subject = buildMembershipAuditSubject({
      voterRecord: voter,
      committee,
      term: committee.term,
      seatNumber,
    });
    const activated = won && !isActive(existing);
    await logAuditEventOrThrow(tx, {
      actor,
      action: "PETITION_RECORDED",
      entity: { type: "CommitteeMembership", id: after.id },
      before: existing && membershipSnapshot(existing),
      after: membershipSnapshot(after),
      metadata: mergeAuditMetadata(
        {
          source: "petition_outcome",
          recordedAt: recordedAt.toISOString(),
          // History reads the result from here: a later cycle overwrites the row's own columns.
          primaryDate,
          outcome,
          voteCount,
          seatNumber,
          ...(overridable.length > 0
            ? {
                bypassedReasons: overridable,
                overrideReason: reasons.get(voter.VRCNUM),
              }
            : {}),
          ...extra,
        },
        subject,
      ),
    });
    if (activated) {
      await logAuditEventOrThrow(tx, {
        actor,
        action: "MEMBER_ACTIVATED",
        entity: { type: "CommitteeMembership", id: after.id },
        before: existing && { status: existing.status },
        after: { status: ACTIVE_MEMBERSHIP_STATUS, seatNumber },
        metadata: mergeAuditMetadata(
          {
            source: "petition_outcome",
            recordedAt: recordedAt.toISOString(),
            candidateVoterRecordId: voter.VRCNUM,
            petitionSeatNumber: seatNumber,
            petitionOutcome: outcome,
            petitionVoteCount: voteCount,
          },
          subject,
        ),
      });
    }
    candidateOutcomes.push({
      membershipId: after.id,
      voterRecordId: voter.VRCNUM,
      outcome,
      voteCount,
      seatNumber,
    });
  }

  const petitionedBefore = new Set(
    committee.seats.filter((s) => s.isPetitioned).map((s) => s.seatNumber),
  );
  await logAuditEventOrThrow(tx, {
    actor,
    action: "PETITION_RECORDED",
    entity: { type: "CommitteeList", id: String(committeeListId) },
    before: {
      seats: [...decidedSeats, ...unmarkedSeats].map((n) => ({
        seatNumber: n,
        isPetitioned: petitionedBefore.has(n),
      })),
    },
    after: {
      ...locationOf(committee),
      seats: [...decidedSeats, ...unmarkedSeats].map((n) => ({
        seatNumber: n,
        isPetitioned: !unmarkedSeats.includes(n),
      })),
    },
    metadata: {
      source: "petition_outcome",
      committeeListId,
      termId,
      recordedAt: recordedAt.toISOString(),
      primaryDate,
      seatCount,
      tiedSeats,
      unmarkedSeats,
      candidateOutcomes,
    } satisfies RecordedResult & Record<string, unknown>,
  });
}

const locationOf = ({ cityTown, legDistrict, electionDistrict }: Committee) => ({
  cityTown,
  legDistrict,
  electionDistrict,
});

// --- The recorded result, read back from the audit log -----------------------

const recordedResultSchema = z.object({
  recordedAt: z.string(),
  primaryDate: calendarDateSchema,
  seatCount: z.number().int(),
  tiedSeats: z.array(z.number().int()),
  unmarkedSeats: z.array(z.number().int()),
  candidateOutcomes: z
    .array(
      z.object({
        membershipId: z.string(),
        voterRecordId: z.string(),
        outcome: z.enum(PETITION_OUTCOMES),
        voteCount: z.number().int().nullable(),
        seatNumber: z.number().int().nullable(),
      }),
    )
    .min(1),
});
type RecordedResult = z.infer<typeof recordedResultSchema>;

const seatsBeforeSchema = z.object({
  seats: z.array(
    z.object({ seatNumber: z.number().int(), isPetitioned: z.boolean() }),
  ),
});

const recordedAtSchema = z.object({ recordedAt: z.string() });
const isFor = (row: { metadata: Prisma.JsonValue }, recordedAt: string) =>
  recordedAtSchema.safeParse(row.metadata).data?.recordedAt === recordedAt;

const NOT_READABLE =
  "This result was recorded before the app kept enough to change it. Ask a developer to correct it.";

/**
 * The committee's result with any later corrections, and the seats as they were before it. Null
 * when the audit log doesn't hold a readable one.
 */
async function readRecordedResult(tx: Tx, committee: Committee) {
  const recordedAt = recordedAtOf(committee)?.toISOString();
  if (!recordedAt) throw conflict("This committee has no recorded result.");
  const rows = (
    await tx.auditLog.findMany({
      where: {
        entityType: "CommitteeList",
        entityId: String(committee.id),
        action: { in: ["PETITION_RECORDED", "PETITION_CORRECTED"] },
      },
      orderBy: { timestamp: "desc" },
    })
  ).filter((row) => isFor(row, recordedAt));
  const original = rows.find((row) => row.action === "PETITION_RECORDED");
  const current = recordedResultSchema.safeParse(rows[0]?.metadata);
  const before = seatsBeforeSchema.safeParse(original?.beforeValue);
  return current.success && before.success
    ? { ...current.data, seatsBefore: before.data.seats }
    : null;
}
type ReadResult = NonNullable<Awaited<ReturnType<typeof readRecordedResult>>>;

// --- Correcting --------------------------------------------------------------

/** Fixes votes or the primary date while every candidate's outcome stays the same. */
export async function correctPetitionResult(
  actor: AuditActor,
  data: PreviewPetitionResultData,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockCommittee(tx, data.committeeListId);
    const committee = await readCommittee(tx, data.committeeListId);
    const recorded = await readRecordedResult(tx, committee);
    if (!recorded) throw conflict(NOT_READABLE);

    const votes = new Map(
      data.candidates.map((c) => [c.voterRecordId, c.voteCount ?? null]),
    );
    const was = recorded.candidateOutcomes;
    if (votes.size !== was.length || was.some((c) => !votes.has(c.voterRecordId))) {
      throw conflict(
        "These aren't the candidates in the recorded result. Reopen it to change who ran.",
      );
    }
    const decided = decidePetitionOutcomes(
      was.map((c) => votes.get(c.voterRecordId)),
      recorded.seatCount,
    );
    if (!decided) {
      throw new HttpError(422, "Every candidate in a primary needs a vote count.");
    }
    if (was.some((c, i) => c.outcome !== decided.outcomes[i])) {
      throw conflict(
        "These votes change who won. Reopen the result to change a winner.",
      );
    }

    const candidateOutcomes = was.map((c) => ({
      ...c,
      voteCount: votes.get(c.voterRecordId) ?? null,
    }));
    const dateChanged = data.primaryDate !== recorded.primaryDate;
    const changed = candidateOutcomes.filter(
      (c, i) => dateChanged || c.voteCount !== was[i]!.voteCount,
    );
    if (changed.length === 0) return;

    const memberships = new Map(
      (
        await tx.committeeMembership.findMany({
          where: { id: { in: changed.map((c) => c.membershipId) } },
          include: { voterRecord: { select: VOTER_NAME_SELECT } },
        })
      ).map((row) => [row.id, row]),
    );
    for (const c of changed) {
      const membership = memberships.get(c.membershipId);
      if (!membership) throw new Error(`Membership ${c.membershipId} not found`);
      const old = was.find((o) => o.membershipId === c.membershipId)!;
      await correctPetitionVotes(
        tx,
        c.membershipId,
        {
          petitionPrimaryDate: calendarDateToDb(recorded.primaryDate),
          petitionVoteCount: old.voteCount,
        },
        {
          petitionPrimaryDate: calendarDateToDb(data.primaryDate),
          petitionVoteCount: c.voteCount,
        },
      );
      await logAuditEventOrThrow(tx, {
        actor,
        action: "PETITION_CORRECTED",
        entity: { type: "CommitteeMembership", id: c.membershipId },
        before: { voteCount: old.voteCount, primaryDate: recorded.primaryDate },
        after: { voteCount: c.voteCount, primaryDate: data.primaryDate },
        metadata: mergeAuditMetadata(
          {
            source: "petition_correction",
            recordedAt: recorded.recordedAt,
            primaryDate: data.primaryDate,
            outcome: c.outcome,
            voteCount: c.voteCount,
            seatNumber: c.seatNumber,
          },
          buildMembershipAuditSubject({
            voterRecord: membership.voterRecord,
            committee,
            term: committee.term,
            seatNumber: c.seatNumber,
          }),
        ),
      });
    }
    await logAuditEventOrThrow(tx, {
      actor,
      action: "PETITION_CORRECTED",
      entity: { type: "CommitteeList", id: String(committee.id) },
      before: { primaryDate: recorded.primaryDate, candidateOutcomes: was },
      after: {
        ...locationOf(committee),
        primaryDate: data.primaryDate,
        candidateOutcomes,
      },
      metadata: {
        source: "petition_correction",
        committeeListId: committee.id,
        termId: committee.termId,
        recordedAt: recorded.recordedAt,
        primaryDate: data.primaryDate,
        seatCount: recorded.seatCount,
        tiedSeats: recorded.tiedSeats,
        unmarkedSeats: recorded.unmarkedSeats,
        candidateOutcomes,
      } satisfies RecordedResult & Record<string, unknown>,
    });
  });
}

// --- Reopening ---------------------------------------------------------------

type ReopenStep = {
  membershipId: string;
  current: Prisma.CommitteeMembershipGetPayload<{
    include: { voterRecord: { select: typeof VOTER_NAME_SELECT } };
  }>;
  /** Null when recording the result created the row. */
  before: MembershipSnapshot | null;
  metadata: Prisma.JsonValue;
};

/** A correction changes these after the snapshot was taken. Reopening replaces them anyway. */
const CORRECTABLE = new Set<string>(["petitionVoteCount", "petitionPrimaryDate"]);

/** What reopening would put back, and the first reason it can't. Writes nothing. */
async function planReopen(
  tx: Tx,
  committee: Committee,
  recorded: ReadResult,
): Promise<{ steps: ReopenStep[]; blocked: string | null }> {
  const steps: ReopenStep[] = [];
  const membershipIds = recorded.candidateOutcomes.map((c) => c.membershipId);
  const [memberships, audits] = await Promise.all([
    tx.committeeMembership.findMany({
      where: { id: { in: membershipIds } },
      include: { voterRecord: { select: VOTER_NAME_SELECT } },
    }),
    tx.auditLog.findMany({
      where: {
        entityType: "CommitteeMembership",
        entityId: { in: membershipIds },
        action: "PETITION_RECORDED",
      },
    }),
  ]);
  for (const membershipId of membershipIds) {
    const current = memberships.find((m) => m.id === membershipId);
    const audit = audits.find(
      (row) => row.entityId === membershipId && isFor(row, recorded.recordedAt),
    );
    const after = parseMembershipSnapshot(audit?.afterValue ?? null);
    const before = parseMembershipSnapshot(audit?.beforeValue ?? null);
    if (!current || !audit || !after || (audit.beforeValue !== null && !before)) {
      return { steps, blocked: NOT_READABLE };
    }
    const changed = changedSnapshotFields(after, membershipSnapshot(current)).some(
      (field) => !CORRECTABLE.has(field),
    );
    if (changed) {
      return {
        steps,
        blocked: `${nameOf(current)} has changed since this result was recorded, so it can't be reopened.`,
      };
    }
    steps.push({ membershipId, current, before, metadata: audit.metadata });
  }

  const others = committee.memberships.filter((m) => !membershipIds.includes(m.id));
  const returning = steps.filter((s) => s.before?.status === ACTIVE_MEMBERSHIP_STATUS);
  const total = others.length + returning.length;
  // Seat numbers alone don't show this: a member can hold a place without having one.
  if (total > recorded.seatCount && others.length > 0) {
    return {
      steps,
      blocked: `Reopening would leave ${total} members for ${recorded.seatCount} seats. Record that someone left, then try again.`,
    };
  }
  for (const { current, before } of steps) {
    if (before?.status !== ACTIVE_MEMBERSHIP_STATUS || isActive(current)) continue;
    const holder = others.find(
      (m) => m.seatNumber !== null && m.seatNumber === before.seatNumber,
    );
    if (holder) {
      return {
        steps,
        blocked: `${nameOf(current)} would go back to seat ${holder.seatNumber}, which ${nameOf(holder)} now holds.`,
      };
    }
    const elsewhere = await tx.committeeMembership.count({
      where: {
        voterRecordId: current.voterRecordId,
        termId: committee.termId,
        status: "ACTIVE",
      },
    });
    if (elsewhere > 0) {
      return {
        steps,
        blocked: `${nameOf(current)} would go back to this committee, but now serves on another.`,
      };
    }
  }
  return { steps, blocked: null };
}

const unpairedReportSchema = z.object({
  unpairedReport: z.object({
    membershipId: z.string(),
    reportedAt: z.string().datetime(),
  }),
});

/**
 * Undoes a recorded result so the right one can be entered: every candidate's row goes back to
 * its audited before-value, and the seats to theirs. Refuses, changing nothing, when any of the
 * candidates changed since.
 */
export async function reopenPetitionResult(
  actor: AuditActor,
  { committeeListId, reason }: ReopenPetitionResultData,
): Promise<void> {
  try {
    await prisma.$transaction((tx) => reopen(tx, actor, committeeListId, reason));
  } catch (error) {
    if (isActiveMembershipPerTermConflict(error) || isSeatTakenConflict(error)) {
      throw conflict(
        "Someone was just seated where a candidate would go back to. Reload the page and check again.",
      );
    }
    throw error;
  }
}

async function reopen(
  tx: Tx,
  actor: AuditActor,
  committeeListId: number,
  reason: string,
): Promise<void> {
  await lockCommittee(tx, committeeListId);
  const committee = await readCommittee(tx, committeeListId);
  const recorded = await readRecordedResult(tx, committee);
  if (!recorded) throw conflict(NOT_READABLE);
  const { steps, blocked } = await planReopen(tx, committee, recorded);
  if (blocked) throw conflict(blocked);

  // Everyone leaves their seat first: the database allows one ACTIVE member per seat.
  await vacateSeatsBeforeRestore(tx, steps.map((s) => s.membershipId));
  // Members come last: one is paired again only with a replacement candidate already restored.
  const goesBackOn = (step: ReopenStep) =>
    Number(step.before?.status === ACTIVE_MEMBERSHIP_STATUS);
  steps.sort((x, y) => goesBackOn(x) - goesBackOn(y));
  for (const { membershipId, current, before } of steps) {
    if (before) await restoreMembership(tx, membershipId, before);
    else await tx.committeeMembership.delete({ where: { id: membershipId } });

    const was = recorded.candidateOutcomes.find(
      (c) => c.membershipId === membershipId,
    )!;
    await logAuditEventOrThrow(tx, {
      actor,
      action: "PETITION_REOPENED",
      entity: { type: "CommitteeMembership", id: membershipId },
      before: membershipSnapshot(current),
      after: before,
      metadata: mergeAuditMetadata(
        {
          source: "petition_reopen",
          reason,
          recordedAt: recorded.recordedAt,
          primaryDate: recorded.primaryDate,
          outcome: was.outcome,
          voteCount: was.voteCount,
          seatNumber: was.seatNumber,
        },
        buildMembershipAuditSubject({
          voterRecord: current.voterRecord,
          committee,
          term: committee.term,
          seatNumber: was.seatNumber,
        }),
      ),
    });
  }
  // After every row is back: a report can only point at a candidate who is SUBMITTED again.
  for (const { membershipId, metadata } of steps) {
    const report = unpairedReportSchema.safeParse(metadata).data?.unpairedReport;
    if (report) {
      await restoreReplacementPairing(
        tx,
        {
          membershipId: report.membershipId,
          exitReportedAt: new Date(report.reportedAt),
        },
        membershipId,
      );
    }
  }

  for (const isPetitioned of [true, false]) {
    await tx.seat.updateMany({
      where: {
        committeeListId,
        termId: committee.termId,
        seatNumber: {
          in: recorded.seatsBefore
            .filter((s) => s.isPetitioned === isPetitioned)
            .map((s) => s.seatNumber),
        },
      },
      data: { petitionOutcomeRecordedAt: null, isPetitioned },
    });
  }
  await logAuditEventOrThrow(tx, {
    actor,
    action: "PETITION_REOPENED",
    entity: { type: "CommitteeList", id: String(committeeListId) },
    before: {
      seats: recorded.seatsBefore.map((s) => ({
        ...s,
        isPetitioned: !recorded.unmarkedSeats.includes(s.seatNumber),
      })),
    },
    after: { ...locationOf(committee), seats: recorded.seatsBefore },
    metadata: {
      source: "petition_reopen",
      committeeListId,
      termId: committee.termId,
      reason,
      recordedAt: recorded.recordedAt,
      primaryDate: recorded.primaryDate,
      tiedSeats: recorded.tiedSeats,
      candidateOutcomes: recorded.candidateOutcomes,
    },
  });
}

// --- Reading -----------------------------------------------------------------

export async function readPetitionResult(
  committeeListId: number,
): Promise<PetitionResultDetail> {
  const committee = await readCommittee(prisma, committeeListId);
  return {
    members: committee.memberships.map((m) => ({
      voterRecordId: m.voterRecordId,
      name: nameOf(m),
      seatNumber: m.seatNumber,
    })),
    result: recordedAtOf(committee) ? await describeResult(committee) : null,
  };
}

async function describeResult(
  committee: Committee,
): Promise<RecordedPetitionResult> {
  const recorded = await readRecordedResult(prisma, committee);
  if (!recorded) {
    return {
      primaryDate: null,
      candidates: [],
      tiedSeats: [],
      reopenBlocked: NOT_READABLE,
    };
  }
  const { steps, blocked } = await planReopen(prisma, committee, recorded);
  const voters = new Map(
    (
      await prisma.voterRecord.findMany({
        where: {
          VRCNUM: { in: recorded.candidateOutcomes.map((c) => c.voterRecordId) },
        },
        select: VOTER_NAME_SELECT,
      })
    ).map((voter) => [voter.VRCNUM, voter]),
  );
  const mostVotesFirst = [...recorded.candidateOutcomes].sort(
    (a, b) =>
      (b.voteCount ?? -1) - (a.voteCount ?? -1) ||
      (a.seatNumber ?? Infinity) - (b.seatNumber ?? Infinity) ||
      0,
  );
  return {
    primaryDate: recorded.primaryDate,
    candidates: mostVotesFirst.map((c) => {
      const before = steps.find((s) => s.membershipId === c.membershipId)?.before;
      const voter = voters.get(c.voterRecordId);
      return {
        voterRecordId: c.voterRecordId,
        name: voter ? personName(voter, c.voterRecordId) : c.voterRecordId,
        voteCount: c.voteCount,
        outcome: c.outcome,
        seatNumber: c.seatNumber,
        beforeResult: before ? placeOf(before) : null,
      };
    }),
    tiedSeats: recorded.tiedSeats,
    reopenBlocked: blocked,
  };
}

const placeSchema = z.object({
  status: z.nativeEnum(MembershipStatus),
  seatNumber: z.number().int().nullable(),
});
const placeOf = (snapshot: MembershipSnapshot) => placeSchema.parse(snapshot);
