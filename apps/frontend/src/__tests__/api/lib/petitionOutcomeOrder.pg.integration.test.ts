/**
 * PostgreSQL-backed check of the order petition outcomes are read in: seat
 * order, then the most recent primary first, for one committee and term.
 *
 * Needs a database built by `prisma migrate deploy`. Run with
 * `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import type { PrismaClient } from "@prisma/client";
import {
  PETITION_OUTCOME_ORDER,
  petitionOutcomeWhere,
} from "~/app/api/lib/petitionOutcomes";

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-petition-order-term";

describePg("Petition outcome order (PostgreSQL)", () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  it("lists one committee's outcomes by seat, then by most recent primary", async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "CommitteeMembership", "Seat", "CommitteeList", "CommitteeTerm", "VoterRecord" CASCADE`,
    );
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "PG petition order term",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
    const [committee, other] = await Promise.all(
      [1, 2].map((electionDistrict) =>
        prisma.committeeList.create({
          data: {
            cityTown: "PG PETITION TOWN",
            legDistrict: 1,
            electionDistrict,
            termId: TERM_ID,
          },
        }),
      ),
    );
    const outcomes = [
      { id: "no-seat", committeeListId: committee!.id, seat: null, primary: "2026-06-23" },
      { id: "seat2", committeeListId: committee!.id, seat: 2, primary: "2026-06-23" },
      { id: "seat1-older", committeeListId: committee!.id, seat: 1, primary: "2024-06-25" },
      { id: "elsewhere", committeeListId: other!.id, seat: 1, primary: "2026-06-23" },
      { id: "seat1-newer", committeeListId: committee!.id, seat: 1, primary: "2026-06-23" },
    ];
    await prisma.voterRecord.createMany({
      data: outcomes.map(({ id }) => ({
        VRCNUM: id,
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: 1,
      })),
    });
    await prisma.committeeMembership.createMany({
      data: outcomes.map(({ id, committeeListId, seat, primary }) => ({
        id,
        voterRecordId: id,
        committeeListId,
        termId: TERM_ID,
        status: "PETITIONED_LOST" as const,
        membershipType: "PETITIONED" as const,
        petitionSeatNumber: seat,
        petitionPrimaryDate: new Date(primary),
      })),
    });

    const rows = await prisma.committeeMembership.findMany({
      where: petitionOutcomeWhere({
        termId: TERM_ID,
        committeeListId: committee!.id,
      }),
      orderBy: PETITION_OUTCOME_ORDER,
      select: { id: true },
    });

    expect(rows.map((row) => row.id)).toEqual([
      "seat1-newer",
      "seat1-older",
      "seat2",
      "no-seat",
    ]);
  });
});
