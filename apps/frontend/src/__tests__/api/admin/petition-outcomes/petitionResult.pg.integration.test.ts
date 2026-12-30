/**
 * PostgreSQL-backed tests of recording, correcting and reopening a committee's petition result.
 *
 * Needs a database built by `prisma migrate deploy`. Run with
 * `pnpm --filter voter-file-tool test:pg`; skips without a local test URL.
 */
import { PrivilegeLevel, type Prisma, type PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { SYSTEM_USER_ID } from "~/lib/auditLog";
import type {
  PetitionResultDetail,
  PetitionResultPreview,
} from "~/lib/validations/committee";
import { expectRollsBackWhenAuditFails } from "../../../utils/auditRollback";

const ADMIN_ID = "pg-pr-admin";
const LEADER_ID = "pg-pr-leader";

jest.mock("~/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "pg-pr-admin", privilegeLevel: "Admin" },
  }),
}));

// The remove route imports letter storage, whose module reads R2 env at load. No letter is
// stored here, so stub it rather than need R2 credentials in CI.
jest.mock("~/lib/s3Utils", () => ({
  copyObject: jest.fn(),
  deleteObject: jest.fn(),
  getPresignedReadUrl: jest.fn(),
  getPresignedSizedUploadUrl: jest.fn(),
  headObject: jest.fn(),
  readObjectPrefix: jest.fn(),
  ON_DEMAND_READ_URL_TTL_SECONDS: 300,
}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TERM_ID = "pg-pr-term";
const URL = "http://localhost/api/admin/petition-outcomes";
type Votes = Record<string, number | undefined>;

describePg("Petition results (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let committeeListId: number;

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function post(name: string, body: unknown) {
    const { POST } = (await import(
      `~/app/api/admin/petition-outcomes/${name}/route`
    )) as { POST: (req: NextRequest) => Promise<Response> };
    return POST(
      new NextRequest(`${URL}/${name}`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    );
  }
  const errorOf = async (response: Response) =>
    ((await response.json()) as { error: string }).error;

  const payload = (votes: Votes, primaryDate = "2026-06-23") => ({
    committeeListId,
    primaryDate,
    candidates: Object.entries(votes).map(([voterRecordId, voteCount]) => ({
      voterRecordId,
      voteCount,
    })),
  });

  async function preview(votes: Votes): Promise<PetitionResultPreview> {
    const response = await post("preview", payload(votes));
    expect(response.status).toBe(200);
    return (await response.json()) as PetitionResultPreview;
  }

  async function record(votes: Votes, reasons: Record<string, string> = {}) {
    const { previewToken } = await preview(votes);
    const data = payload(votes);
    return post("record", {
      ...data,
      candidates: data.candidates.map((c) => ({
        ...c,
        overrideReason: reasons[c.voterRecordId],
      })),
      previewToken,
    });
  }

  async function detail(): Promise<PetitionResultDetail> {
    const { GET } = await import("~/app/api/admin/petition-outcomes/route");
    const response = await GET(
      new NextRequest(`${URL}?committeeListId=${committeeListId}`),
    );
    expect(response.status).toBe(200);
    return (await response.json()) as PetitionResultDetail;
  }

  const reopen = (reason = "Typed wrong") =>
    post("reopen", { committeeListId, reason });

  const rowOf = (voterRecordId: string) =>
    prisma.committeeMembership.findFirst({
      where: { voterRecordId, committeeListId },
    });
  const seats = async () =>
    (
      await prisma.seat.findMany({
        where: { committeeListId },
        orderBy: { seatNumber: "asc" },
      })
    ).map((s) => ({
      petitioned: s.isPetitioned,
      recorded: s.petitionOutcomeRecordedAt !== null,
    }));
  const allRows = () =>
    prisma.committeeMembership.findMany({ orderBy: { id: "asc" } });
  const everything = async () => ({
    rows: await allRows(),
    seats: await prisma.seat.findMany({ orderBy: { id: "asc" } }),
  });

  const member = (
    voterRecordId: string,
    data: Partial<Prisma.CommitteeMembershipUncheckedCreateInput> = {},
  ) =>
    prisma.committeeMembership.create({
      data: {
        voterRecordId,
        committeeListId,
        termId: TERM_ID,
        status: "ACTIVE",
        ...data,
      },
    });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog", "EligibilityFlag", "CommitteeMembership", "MeetingRecord", "Seat", "CommitteeList", "CommitteeTerm", "CommitteeGovernanceConfig", "VoterRecord", "User" CASCADE`,
    );
    await prisma.user.createMany({
      data: [
        { id: ADMIN_ID, email: "pr-admin@example.org", privilegeLevel: PrivilegeLevel.Admin },
        { id: LEADER_ID, email: "pr-leader@example.org", privilegeLevel: PrivilegeLevel.Leader },
        { id: SYSTEM_USER_ID, email: "system@example.org", privilegeLevel: PrivilegeLevel.Developer },
      ],
    });
    await prisma.committeeGovernanceConfig.create({
      data: {
        requiredPartyCode: "DEM",
        maxSeatsPerLted: 4,
        requireAssemblyDistrictMatch: false,
      },
    });
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "PG petition result term",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
    committeeListId = (
      await prisma.committeeList.create({
        data: { cityTown: "PG PR TOWN", legDistrict: 1, electionDistrict: 1, termId: TERM_ID },
      })
    ).id;
    await prisma.seat.createMany({
      data: [1, 2, 3, 4].map((seatNumber) => ({ committeeListId, termId: TERM_ID, seatNumber })),
    });
    await prisma.voterRecord.createMany({
      data: ["A", "B", "C", "D", "E", "F", "X"].map((VRCNUM) => ({
        VRCNUM,
        firstName: VRCNUM,
        lastName: "SAMPLE",
        party: VRCNUM === "X" ? "REP" : "DEM",
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: 1,
      })),
    });
  });

  describe("recording", () => {
    it("seats the top four and keeps everyone's votes", async () => {
      expect((await record({ A: 10, B: 50, C: 40, D: 30, E: 20 })).status).toBe(200);

      expect(await rowOf("B")).toMatchObject({
        status: "ACTIVE",
        membershipType: "PETITIONED",
        seatNumber: 1,
        petitionSeatNumber: 1,
        petitionVoteCount: 50,
      });
      expect(await rowOf("A")).toMatchObject({
        status: "PETITIONED_LOST",
        seatNumber: null,
        petitionSeatNumber: null,
        petitionVoteCount: 10,
      });
      expect(await prisma.committeeMembership.count({ where: { status: "ACTIVE" } })).toBe(4);
      expect(await seats()).toEqual(Array(4).fill({ petitioned: true, recorded: true }));
    });

    it("leaves a tied last seat vacant and petitioned, beside winners and a loser", async () => {
      expect((await record({ A: 50, B: 40, C: 30, D: 20, E: 20, F: 5 })).status).toBe(200);

      expect((await rowOf("D"))?.status).toBe("PETITIONED_TIE");
      expect((await rowOf("E"))?.status).toBe("PETITIONED_TIE");
      expect((await rowOf("F"))?.status).toBe("PETITIONED_LOST");
      expect((await seats())[3]).toEqual({ petitioned: true, recorded: true });
      expect((await detail()).result?.tiedSeats).toEqual([4]);
      expect((await detail()).result?.candidates.map((c) => c.voteCount)).toEqual([
        50, 40, 30, 20, 20, 5,
      ]);
    });

    it("gives whoever is appointed to the tied seat that petitioned seat", async () => {
      await record({ A: 50, B: 40, C: 30, D: 20, E: 20 });
      const { POST } = await import("~/app/api/committee/add/route");
      const response = await POST(
        new NextRequest("http://localhost/api/committee/add", {
          method: "POST",
          body: JSON.stringify({
            cityTown: "PG PR TOWN",
            legDistrict: 1,
            electionDistrict: 1,
            memberId: "D",
            membershipType: "APPOINTED",
          }),
        }),
      );
      expect(response.status).toBe(200);
      expect(await rowOf("D")).toMatchObject({ status: "ACTIVE", seatNumber: 4 });
      expect((await seats())[3]?.petitioned).toBe(true);
    });

    it("leaves seats nobody ran for alone when fewer than four petition", async () => {
      expect((await record({ A: undefined, B: undefined })).status).toBe(200);
      const petitioned = { petitioned: true, recorded: true };
      const untouched = { petitioned: false, recorded: false };
      expect(await seats()).toEqual([petitioned, petitioned, untouched, untouched]);
    });

    it("keeps a sitting winner's seat and start date, and audits the whole row", async () => {
      const activatedAt = new Date("2026-03-01T12:00:00Z");
      const { id } = await member("A", { seatNumber: 3, activatedAt, membershipType: "APPOINTED" });
      await record({ A: undefined, B: undefined });

      expect(await rowOf("A")).toMatchObject({
        seatNumber: 3,
        activatedAt,
        membershipType: "PETITIONED",
      });
      expect(await rowOf("B")).toMatchObject({ seatNumber: 1 });
      const audits = await prisma.auditLog.findMany({ where: { entityId: id } });
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        action: "PETITION_RECORDED",
        beforeValue: {
          activatedAt: activatedAt.toISOString(),
          membershipType: "APPOINTED",
          seatNumber: 3,
        },
      });
    });

    it("keeps the contact details a Leader typed out of the audit log", async () => {
      await member("A", {
        status: "SUBMITTED",
        submissionMetadata: {
          email: "invented@example.org",
          phone: "555-0100",
          requestNotes: "invented note",
        },
      });
      await record({ A: undefined });
      await reopen();
      const audits = await prisma.auditLog.findMany();
      expect(JSON.stringify(audits)).not.toMatch(/invented|555-0100/);
      const row = audits.find(
        (a) => a.action === "PETITION_RECORDED" && a.entityType === "CommitteeMembership",
      );
      const fields = [
        "activatedAt", "confirmedAt", "exitReportedAt", "exitReportedById", "exitReportedKind",
        "meetingRecordId", "membershipType", "petitionPrimaryDate", "petitionSeatNumber",
        "petitionVoteCount", "rejectedAt", "rejectionNote", "removalNotes", "removalReason",
        "removedAt", "replacementMembershipId", "resignationDateReceived",
        "resignationLetterContentType", "resignationLetterFileName", "resignationLetterKey",
        "resignationMethod", "resignedAt", "seatNumber", "status", "submittedAt", "submittedById",
      ];
      expect(Object.keys(row!.beforeValue as object).sort()).toEqual(fields);
      expect(Object.keys(row!.afterValue as object).sort()).toEqual(fields);
    });

    it("waits for a replacement candidate being rejected instead of deadlocking", async () => {
      // The outgoing member's id sorts first, so locking by id alone would take that row first.
      await member("F", { id: "pr-1-outgoing", seatNumber: 1 });
      await member("A", { id: "pr-2-candidate", status: "SUBMITTED" });
      const votes = { B: undefined };
      const { previewToken } = await preview(votes);
      let recording: Promise<Response> | undefined;
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "CommitteeMembership" WHERE id = 'pr-2-candidate' FOR UPDATE`;
        recording = post("record", { ...payload(votes), previewToken });
        await new Promise((resolve) => setTimeout(resolve, 300));
        await tx.$queryRaw`SELECT id FROM "CommitteeMembership" WHERE id = 'pr-1-outgoing' FOR UPDATE`;
      });
      expect((await recording)?.status).toBe(200);
    });

    it("doesn't deadlock with a meeting that rejects one candidate and accepts another", async () => {
      const { confirmSubmittedMembership, rejectSubmittedMembership } = await import(
        "~/app/api/lib/membershipConfirmation"
      );
      const rejected = await member("A", { status: "SUBMITTED" });
      const accepted = await member("B", { status: "SUBMITTED" });
      const votes = { C: undefined };
      const { previewToken } = await preview(votes);
      const actor = { userId: ADMIN_ID, userRole: PrivilegeLevel.Admin };
      const meeting = await prisma.meetingRecord.create({
        data: { meetingDate: new Date("2026-02-05"), createdById: ADMIN_ID },
      });
      let recording: Promise<Response> | undefined;
      await prisma.$transaction(async (tx) => {
        await rejectSubmittedMembership(tx, { membershipId: rejected.id, actor });
        recording = post("record", { ...payload(votes), previewToken });
        await new Promise((resolve) => setTimeout(resolve, 300));
        await confirmSubmittedMembership(tx, {
          membershipId: accepted.id,
          replacing: null,
          meetingRecordId: meeting.id,
          actor,
          maxSeats: 4,
          membershipType: "APPOINTED",
        });
      });
      // The committee changed after the preview, so the recording is refused, not broken.
      expect((await recording)?.status).toBe(409);
      expect((await rowOf("B"))?.status).toBe("ACTIVE");
    });

    describe("one petition win marks one seat", () => {
      const inTown = { cityTown: "PG PR TOWN", legDistrict: 1, electionDistrict: 1 };
      async function call(route: "add" | "remove" | "requestAdd", body: object) {
        const { POST } = (await import(`~/app/api/committee/${route}/route`)) as {
          POST: (req: NextRequest) => Promise<Response>;
        };
        const response = await POST(
          new NextRequest(`http://localhost/api/committee/${route}`, {
            method: "POST",
            body: JSON.stringify({ ...inTown, ...body }),
          }),
        );
        expect(response.status).toBeLessThan(300);
      }
      const add = (memberId: string, membershipType: "PETITIONED" | "APPOINTED") =>
        call("add", { memberId, membershipType });
      const leave = (memberId: string) =>
        call("remove", { memberId, removalReason: "OTHER", removalNotes: "left" });
      const marks = async () =>
        (await seats()).flatMap((s, i) => (s.petitioned ? [i + 1] : []));

      it.each([
        ["still typed as petitioned", async () => undefined],
        ["requested again", () => call("requestAdd", { addMemberId: "A" })],
        ["back as an appointed member", () => add("A", "APPOINTED")],
      ])("moves the mark from a winner's lost seat: %s", async (_how, comeBack) => {
        await add("A", "PETITIONED");
        await leave("A");
        await add("B", "APPOINTED");
        await comeBack();
        expect(await marks()).toEqual([1]);
        const before = await everything();

        expect((await preview({ A: undefined })).unmarkedSeats).toEqual([1]);
        expect((await record({ A: undefined })).status).toBe(200);
        expect((await rowOf("A"))?.seatNumber).toBe(2);
        expect(await marks()).toEqual([2]);

        expect((await reopen()).status).toBe(200);
        expect(await everything()).toEqual(before);
      });

      it("keeps the mark while someone else who petitioned for the seat holds it", async () => {
        await add("A", "PETITIONED");
        await leave("A");
        await add("B", "PETITIONED");
        await record({ A: undefined });
        expect(await marks()).toEqual([1, 2]);
      });

      it("keeps the mark of a seat the winner was only appointed to", async () => {
        await add("A", "APPOINTED");
        await leave("A");
        await add("B", "PETITIONED");
        await record({ A: undefined });
        expect(await marks()).toEqual([1, 2]);
      });

      it("moves one mark when two winners petitioned for the same seat in turn", async () => {
        await add("A", "PETITIONED");
        await leave("A");
        await add("B", "PETITIONED");
        await leave("B");
        await add("C", "APPOINTED");
        await record({ A: undefined, B: undefined });
        expect(await marks()).toEqual([2, 3]);
      });
    });

    it("fills a vacant seat already marked petitioned before marking another", async () => {
      await prisma.seat.updateMany({ where: { seatNumber: 3 }, data: { isPetitioned: true } });
      await record({ A: undefined });
      expect((await rowOf("A"))?.seatNumber).toBe(3);
      expect((await seats()).filter((s) => s.petitioned)).toHaveLength(1);
    });

    it("clears a pending resignation report, confirmation and meeting from a sitting member who loses", async () => {
      const meeting = await prisma.meetingRecord.create({
        data: { meetingDate: new Date("2026-02-05"), createdById: ADMIN_ID },
      });
      await member("E", {
        seatNumber: 1,
        confirmedAt: new Date("2026-02-05"),
        meetingRecordId: meeting.id,
        exitReportedAt: new Date("2026-06-01"),
        exitReportedById: LEADER_ID,
        exitReportedKind: "RESIGNATION",
        resignationDateReceived: new Date("2026-06-01"),
        resignationMethod: "EMAIL",
        removalNotes: "moving away",
      });
      await record({ A: 50, B: 40, C: 30, D: 20, E: 5 });
      expect(await rowOf("E")).toMatchObject({
        status: "PETITIONED_LOST",
        seatNumber: null,
        confirmedAt: null,
        meetingRecordId: null,
        exitReportedAt: null,
        resignationDateReceived: null,
        resignationMethod: null,
        removalNotes: null,
      });
    });

    it("refuses a second result, so a winner can't be entered as losing another seat", async () => {
      await record({ A: 50, B: 40, C: 30, D: 20, E: 5 });
      const response = await post("preview", payload({ A: 5, B: 40, C: 30, D: 20, E: 50 }));
      expect(response.status).toBe(409);
      expect((await rowOf("A"))?.status).toBe("ACTIVE");
    });

    it("refuses, by name, when a member outside the result leaves too few seats", async () => {
      await member("F", { seatNumber: 2 });
      const response = await post("preview", payload({ A: 50, B: 40, C: 30, D: 20, E: 5 }));
      expect(response.status).toBe(409);
      expect(await errorOf(response)).toContain("F SAMPLE (seat 2)");
    });

    it("counts members with no seat number against the seats", async () => {
      await member("F");
      expect((await post("preview", payload({ A: 1, B: 1, C: 1, D: 1 }))).status).toBe(409);
    });

    it("asks for every vote count in a primary", async () => {
      const response = await post("preview", payload({ A: 50, B: 40, C: 30, D: 20, E: undefined }));
      expect(response.status).toBe(422);
      expect(await errorOf(response)).toContain("vote count");
    });

    it("names each person and what happens to them, and writes nothing", async () => {
      await member("E", { seatNumber: 1 });
      const before = await everything();
      const result = await preview({ A: 50, B: 40, C: 30, D: 20, E: 5 });
      expect(result.candidates[0]).toMatchObject({
        name: "A SAMPLE",
        party: "DEM",
        outcome: "WON",
        current: null,
        seatNumber: 1,
      });
      expect(result.candidates[4]).toMatchObject({
        outcome: "LOST",
        current: { status: "ACTIVE", seatNumber: 1 },
        seatNumber: null,
      });
      expect(await everything()).toEqual(before);
      expect(await prisma.auditLog.count()).toBe(0);
    });

    it("seats an ineligible winner only with a reason, and keeps the reason", async () => {
      expect((await preview({ X: undefined })).candidates[0]?.overridable).toEqual([
        "PARTY_MISMATCH",
      ]);
      expect((await record({ X: undefined })).status).toBe(422);
      expect(await rowOf("X")).toBeNull();

      expect((await record({ X: undefined }, { X: "Certified by the BOE" })).status).toBe(200);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { entityType: "CommitteeMembership", action: "PETITION_RECORDED" },
      });
      expect(audit.metadata).toMatchObject({
        bypassedReasons: ["PARTY_MISMATCH"],
        overrideReason: "Certified by the BOE",
      });
    });

    it("never seats someone who serves on another committee, reason or not", async () => {
      const other = await prisma.committeeList.create({
        data: { cityTown: "PG PR TOWN", legDistrict: 1, electionDistrict: 2, termId: TERM_ID },
      });
      await member("A", { committeeListId: other.id, seatNumber: 1 });
      expect((await record({ A: undefined }, { A: "Please" })).status).toBe(422);
      expect(await rowOf("A")).toBeNull();
    });

    it("refuses when the committee changed after the preview", async () => {
      const { previewToken } = await preview({ A: undefined });
      await member("B", { seatNumber: 1 });
      const response = await post("record", { ...payload({ A: undefined }), previewToken });
      expect(response.status).toBe(409);
      expect(await rowOf("A")).toBeNull();
    });

    it("saves one of two identical requests sent at once", async () => {
      const votes = { A: 50, B: 40, C: 30, D: 20, E: 5 };
      const { previewToken } = await preview(votes);
      const body = { ...payload(votes), previewToken };
      const statuses = (
        await Promise.all([post("record", body), post("record", body)])
      ).map((r) => r.status);
      expect(statuses.sort()).toEqual([200, 409]);
      expect(await prisma.committeeMembership.count()).toBe(5);
    });

    it("waits for a member being seated, then sees them", async () => {
      const votes = { A: undefined, B: undefined, C: undefined, D: undefined };
      const { previewToken } = await preview(votes);
      let recording: Promise<Response> | undefined;
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "CommitteeList" WHERE id = ${committeeListId} FOR UPDATE`;
        recording = post("record", { ...payload(votes), previewToken });
        await new Promise((resolve) => setTimeout(resolve, 200));
        await tx.committeeMembership.create({
          data: { voterRecordId: "F", committeeListId, termId: TERM_ID, status: "ACTIVE", seatNumber: 4 },
        });
      });
      expect((await recording)?.status).toBe(409);
      expect(await prisma.committeeMembership.count()).toBe(1);
    });

    it("writes nothing when its audit row can't be written", async () => {
      const votes = { A: 50, B: 40, C: 30, D: 20, E: 5 };
      await member("E", { seatNumber: 1 });
      const { previewToken } = await preview(votes);
      await expectRollsBackWhenAuditFails(prisma, {
        run: () => post("record", { ...payload(votes), previewToken }),
        snapshot: everything,
      });
    });
  });

  it("refuses two ACTIVE members in one seat, but not two former ones", async () => {
    await member("A", { seatNumber: 1 });
    await expect(member("B", { seatNumber: 1 })).rejects.toMatchObject({ code: "P2002" });
    await member("C", { seatNumber: 1, status: "RESIGNED" });
    await member("D", { seatNumber: 1, status: "RESIGNED" });
  });

  describe("correcting", () => {
    const votes = { A: 50, B: 40, C: 30, D: 20, E: 5 };

    it("fixes votes and the date while the winners stay, and audits both versions", async () => {
      await record({ ...votes, A: 500 });
      const winner = await rowOf("A");
      const response = await post("correct", payload(votes, "2026-06-24"));
      expect(response.status).toBe(200);
      expect(await rowOf("A")).toEqual({
        ...winner,
        petitionVoteCount: 50,
        petitionPrimaryDate: new Date("2026-06-24"),
      });
      expect((await detail()).result).toMatchObject({
        primaryDate: "2026-06-24",
        candidates: expect.arrayContaining([
          expect.objectContaining({ voterRecordId: "A", voteCount: 50, outcome: "WON" }),
        ]) as unknown,
      });
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: "PETITION_CORRECTED", entityType: "CommitteeList" },
      });
      expect(audit.beforeValue).toMatchObject({ primaryDate: "2026-06-23" });
      expect(audit.afterValue).toMatchObject({ primaryDate: "2026-06-24" });
    });

    it.each([
      ["change a winner", { A: 1, B: 40, C: 30, D: 20, E: 5 }],
      ["make a tie", { A: 50, B: 40, C: 30, D: 5, E: 5 }],
      ["change who ran", { A: 50, B: 40, C: 30, D: 20, F: 5 }],
    ])("refuses votes that %s", async (_what, changed) => {
      await record(votes);
      const before = await everything();
      expect((await post("correct", payload(changed))).status).toBe(409);
      expect(await everything()).toEqual(before);
    });

    it("works after a winner left, without touching a loser's later membership", async () => {
      await record(votes);
      await prisma.committeeMembership.updateMany({
        where: { voterRecordId: "A" },
        data: { status: "RESIGNED", resignedAt: new Date() },
      });
      await prisma.committeeMembership.updateMany({
        where: { voterRecordId: "E" },
        data: {
          status: "ACTIVE",
          seatNumber: 1,
          membershipType: "APPOINTED",
          petitionVoteCount: null,
          petitionPrimaryDate: null,
        },
      });
      const appointed = await rowOf("E");
      expect((await post("correct", payload({ ...votes, A: 51, E: 6 }))).status).toBe(200);
      expect((await rowOf("A"))?.petitionVoteCount).toBe(51);
      expect(await rowOf("E")).toEqual(appointed);
    });

    it("writes nothing when its audit row can't be written", async () => {
      await record(votes);
      await expectRollsBackWhenAuditFails(prisma, {
        run: () => post("correct", payload({ ...votes, A: 51 })),
        snapshot: everything,
      });
    });
  });

  describe("reopening", () => {
    it("puts every row and seat back, then takes the right result", async () => {
      await prisma.seat.updateMany({ where: { seatNumber: 2 }, data: { isPetitioned: true } });
      const outgoing = await member("F", {
        seatNumber: 2,
        exitReportedAt: new Date("2026-06-01"),
        exitReportedById: LEADER_ID,
        exitReportedKind: "REMOVAL",
        removalReason: "OTHER",
        removalNotes: "moved",
      });
      const candidate = await member("A", {
        status: "SUBMITTED",
        submittedById: LEADER_ID,
        submissionMetadata: { requestNotes: "please", nested: { b: 1, a: 2 } },
      });
      await prisma.committeeMembership.update({
        where: { id: outgoing.id },
        data: { replacementMembershipId: candidate.id },
      });
      await member("B", {
        status: "RESIGNED",
        resignedAt: new Date("2026-04-01"),
        resignationMethod: "EMAIL",
        resignationDateReceived: new Date("2026-04-01"),
      });
      const before = await everything();

      expect((await record({ A: 50, B: 40, C: 30, D: 20, E: 10, F: 5 })).status).toBe(200);
      expect((await rowOf("F"))?.status).toBe("PETITIONED_LOST");
      expect((await detail()).result).toMatchObject({ reopenBlocked: null });

      expect((await reopen()).status).toBe(200);
      expect(await everything()).toEqual(before);
      expect((await detail()).result).toBeNull();
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: "PETITION_REOPENED", entityType: "CommitteeList" },
      });
      expect(audit.metadata).toMatchObject({ reason: "Typed wrong" });

      expect((await record({ A: 5, B: 40, C: 30, D: 20, E: 10, F: 50 })).status).toBe(200);
      expect(await rowOf("F")).toMatchObject({ status: "ACTIVE", seatNumber: 2 });
    });

    it.each([
      ["wasn't in the result", { A: undefined }],
      ["won beside them", { F: undefined, A: undefined }],
    ])("pairs a replacement candidate again with a member who %s", async (_who, votes) => {
      const outgoing = await member("F", {
        seatNumber: 2,
        exitReportedAt: new Date("2026-06-01"),
        exitReportedById: LEADER_ID,
        exitReportedKind: "REMOVAL",
        removalReason: "OTHER",
        removalNotes: "moved",
      });
      const candidate = await member("A", { status: "SUBMITTED" });
      await prisma.committeeMembership.update({
        where: { id: outgoing.id },
        data: { replacementMembershipId: candidate.id },
      });
      const before = await everything();
      await record(votes);
      expect((await rowOf("F"))?.replacementMembershipId).toBeNull();
      expect((await reopen()).status).toBe(200);
      expect(await everything()).toEqual(before);
    });

    it("works after a correction", async () => {
      await record({ A: 5 });
      await post("correct", payload({ A: 6 }));
      expect((await reopen()).status).toBe(200);
      expect(await rowOf("A")).toBeNull();
    });

    it("resolves a flag raised on a winner who goes back to not being a member", async () => {
      const { id } = await member("A", { status: "REJECTED" });
      await record({ A: undefined });
      const flag = await prisma.eligibilityFlag.create({
        data: {
          membershipId: id,
          committeeListId,
          voterRecordId: "A",
          termId: TERM_ID,
          reason: "PARTY_MISMATCH",
        },
      });
      await reopen();
      expect(
        await prisma.eligibilityFlag.findUniqueOrThrow({ where: { id: flag.id } }),
      ).toMatchObject({ status: "RESOLVED_BY_RESCAN" });
    });

    it("refuses, changing nothing, when a candidate changed since", async () => {
      await record({ A: undefined, B: undefined });
      await prisma.committeeMembership.updateMany({
        where: { voterRecordId: "A" },
        data: { status: "RESIGNED", resignedAt: new Date() },
      });
      expect((await detail()).result?.reopenBlocked).toContain("A SAMPLE has changed");
      const before = await everything();
      expect((await reopen()).status).toBe(409);
      expect(await everything()).toEqual(before);
    });

    it("refuses when someone now holds the seat a loser would go back to", async () => {
      await member("E", { seatNumber: 4 });
      await record({ A: 50, B: 40, C: 30, D: 5, E: 5 });
      await member("F", { seatNumber: 4 });
      const response = await reopen();
      expect(response.status).toBe(409);
      expect(await errorOf(response)).toContain("F SAMPLE now holds");
    });

    it("refuses when a loser who would go back now serves elsewhere", async () => {
      await member("E", { seatNumber: 4 });
      await record({ A: 50, B: 40, C: 30, D: 20, E: 5 });
      const other = await prisma.committeeList.create({
        data: { cityTown: "PG PR TOWN", legDistrict: 1, electionDistrict: 2, termId: TERM_ID },
      });
      await member("E", { committeeListId: other.id, seatNumber: 1 });
      expect(await errorOf(await reopen())).toContain("now serves on another");
    });

    it("refuses a result recorded without the full earlier rows", async () => {
      await prisma.seat.updateMany({
        where: { seatNumber: 1 },
        data: { petitionOutcomeRecordedAt: new Date() },
      });
      expect((await detail()).result).toMatchObject({ primaryDate: null, candidates: [] });
      const response = await post("preview", payload({ A: undefined }));
      expect(await errorOf(response)).toContain("Ask a developer");
      expect((await reopen()).status).toBe(409);
    });

    it("puts back a winner who had no seat number and the loser whose seat they took", async () => {
      await member("A");
      await member("E", { seatNumber: 1 });
      const before = await everything();
      await record({ A: 50, B: 40, C: 30, D: 20, E: 5 });
      expect((await rowOf("A"))?.seatNumber).toBe(1);
      expect((await reopen()).status).toBe(200);
      expect(await everything()).toEqual(before);
    });

    it("refuses when it would leave more members than seats", async () => {
      await member("A");
      for (const [id, seatNumber] of [["B", 2], ["C", 3], ["D", 4]] as const) {
        await member(id, { seatNumber });
      }
      await record({ B: 50, C: 40, D: 30, A: 5, E: 5 });
      await member("F", { seatNumber: 1 });
      const before = await everything();
      const response = await reopen();
      expect(response.status).toBe(409);
      expect(await errorOf(response)).toContain("5 members for 4 seats");
      expect(await everything()).toEqual(before);
    });

    it("leaves no trace of the win in a Leader's history or in the member's next seat", async () => {
      await member("A", { status: "REJECTED" });
      await record({ A: undefined });
      const history = async () => {
        const { loadMembershipHistory } = await import("~/app/api/lib/membershipHistory");
        const memberships = await prisma.committeeMembership.findMany({
          where: { committeeListId },
          include: { voterRecord: true },
        });
        return (
          await loadMembershipHistory({ isAdmin: false, limit: 20, memberships, committeeListId })
        ).events.map((e) => e.kind);
      };
      expect(await history()).toEqual(["activated"]);
      await reopen();
      expect(await history()).toEqual([]);

      await member("B", { seatNumber: 1 });
      const { POST } = await import("~/app/api/committee/add/route");
      const response = await POST(
        new NextRequest("http://localhost/api/committee/add", {
          method: "POST",
          body: JSON.stringify({
            cityTown: "PG PR TOWN",
            legDistrict: 1,
            electionDistrict: 1,
            memberId: "A",
            membershipType: "PETITIONED",
          }),
        }),
      );
      expect(response.status).toBe(200);
      expect((await rowOf("A"))?.seatNumber).toBe(2);
      expect((await seats())[1]?.petitioned).toBe(true);
    });

    it("needs a reason, and a recorded result", async () => {
      expect((await reopen(" ")).status).toBe(422);
      expect((await reopen()).status).toBe(409);
    });

    it("writes nothing when its audit row can't be written", async () => {
      await member("E", { seatNumber: 1 });
      await record({ A: 50, B: 40, C: 30, D: 20, E: 5 });
      await expectRollsBackWhenAuditFails(prisma, {
        run: () => reopen(),
        snapshot: everything,
      });
    });
  });
});
