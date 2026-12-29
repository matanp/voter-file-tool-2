/**
 * Reproduces the deadlocks the `FOR UPDATE` locks can cause, with the real routes. A case passes
 * when it ends the way its title says, so the deadlock cases pass while the deadlock is there.
 *
 * Run with `test:pg`, against a database built by `prisma migrate deploy`.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import { parseBoundaryFile } from "~/lib/boundaries/boundaryFile";
import small from "~/__tests__/fixtures/boundaries/small.json";
import { calls, LockHarness, locks, request, type Rewrite } from "./lockHarness";

const ADMIN_ID = "pg-lock-admin";
jest.mock("~/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "pg-lock-admin", privilegeLevel: "Admin" },
  }),
}));
jest.mock("~/lib/s3Utils", () => ({}));

const describePg = process.env.POSTGRES_PRISMA_URL_TEST ? describe : describe.skip;

const TERM_ID = "pg-lock-term";
const TOWN_A = { cityTown: "LOCK TOWN A", legDistrict: 1, electionDistrict: 1 };
const TOWN_B = { cityTown: "LOCK TOWN B", legDistrict: 2, electionDistrict: 3 };
const V = "900000001";
const W = "900000002";
const X = "900000003";
const Y = "900000004";
const Z = "900000005";
const ALL = [V, W, X, Y, Z];

/** Weakens only the locks on these tables. */
const noKey = (...tables: string[]): Variant => ({ noKeyOn: tables });
const MAIN: Variant = {};
type Town = "a" | "b";
type Variant = Omit<Rewrite, "lockFirst"> & { lockFirst?: Record<string, Town[]> };
/**
 * The whole proposed fix: every writer locks its committees first, lowest id first, and every
 * lock leaves foreign-key checks alone.
 */
const fix = (leader: Town = "a", petition: Town = "a"): Variant => ({
  noKeyOn: ["CommitteeList", "CommitteeMembership", "VoterRecord"],
  emptyCommitteeUpsert: true,
  lockFirst: {
    leader: [leader],
    petition: [petition],
    meeting: ["a", "b"],
    first: ["a", "b"],
    second: ["a", "b"],
  },
});

type Handler = (req: never, ...context: unknown[]) => Promise<Response>;

describePg("FOR UPDATE locks (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let harness: LockHarness;
  let route: Record<
    | "add" | "requestAdd" | "handleRequest" | "accept" | "undo" | "petition"
    | "decisions" | "bulk" | "exitReport" | "rescan" | "governance",
    Handler
  >;
  let a: number;
  let b: number;
  let meetingId: string;
  let directory: string;
  let cwd: jest.SpyInstance;

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
    harness = new LockHarness(prisma);
    const post = async (module: Promise<unknown>, method = "POST") =>
      ((await module) as Record<string, Handler>)[method]!;
    route = {
      add: await post(import(process.env.LOCK_CHECK_ADD_ROUTE ?? "~/app/api/committee/add/route")),
      requestAdd: await post(import("~/app/api/committee/requestAdd/route")),
      handleRequest: await post(import("~/app/api/committee/handleRequest/route")),
      accept: await post(import("~/app/api/admin/handleCommitteeDiscrepancy/route")),
      undo: await post(import("~/app/api/admin/handleCommitteeDiscrepancy/undo/route")),
      petition: await post(import("~/app/api/admin/petition-outcomes/record/route")),
      decisions: await post(import("~/app/api/admin/meetings/[meetingId]/decisions/route")),
      bulk: await post(import("~/app/api/admin/bulkLoadCommittees/route")),
      exitReport: await post(import("~/app/api/committee/exitReport/route")),
      rescan: await post(import("~/app/api/admin/eligibility-flags/run/route")),
      governance: await post(import("~/app/api/admin/governance-config/route"), "PATCH"),
    };
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "lock-check-"));
    fs.mkdirSync(path.join(directory, "data"));
    cwd = jest.spyOn(process, "cwd").mockReturnValue(directory);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterAll(async () => {
    cwd?.mockRestore();
    if (directory) fs.rmSync(directory, { recursive: true });
    await harness?.observer.$disconnect();
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    harness.reset();
    await harness.idle();
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog", "EligibilityFlag", "CommitteeUploadDiscrepancy", "CommitteeMembership", "MeetingRecord", "Seat", "CommitteeList", "CommitteeTerm", "CommitteeGovernanceConfig", "LtedDistrictCrosswalk", "DropdownLists", "VoterRecord", "User" CASCADE`,
    );
    await prisma.user.createMany({
      data: [
        { id: ADMIN_ID, email: "lock-admin@example.org", privilegeLevel: PrivilegeLevel.Admin },
        { id: "system", email: "system@internal", privilegeLevel: PrivilegeLevel.Developer },
      ],
    });
    await prisma.dropdownLists.create({ data: { party: ["DEM"] } });
    await prisma.committeeGovernanceConfig.create({
      data: {
        id: "pg-lock-governance",
        requiredPartyCode: "DEM",
        maxSeatsPerLted: 4,
        requireAssemblyDistrictMatch: false,
        nonOverridableIneligibilityReasons: [],
      },
    });
    await prisma.committeeTerm.create({
      data: {
        id: TERM_ID,
        label: "PG lock term",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2028-12-31"),
        isActive: true,
      },
    });
    a = (await prisma.committeeList.create({ data: { ...TOWN_A, termId: TERM_ID } })).id;
    b = (await prisma.committeeList.create({ data: { ...TOWN_B, termId: TERM_ID } })).id;
    // B's seats come first in the table, which decides the order the backfill locks them in.
    for (const committeeListId of [b, a]) {
      await prisma.seat.createMany({
        data: [1, 2, 3, 4].map((seatNumber) => ({ committeeListId, termId: TERM_ID, seatNumber })),
      });
    }
    await prisma.voterRecord.createMany({
      data: ALL.map((VRCNUM) => ({
        VRCNUM,
        firstName: "PAT",
        lastName: "SAMPLE",
        party: "DEM",
        houseNum: 10,
        street: "Oak St",
        city: "Testville",
        state: "NY",
        zipCode: "14604",
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: 1,
      })),
    });
    meetingId = (
      await prisma.meetingRecord.create({
        data: { meetingDate: new Date("2026-12-05"), createdById: ADMIN_ID },
      })
    ).id;
  });

  afterEach(() => {
    harness.releaseAll();
    if (expect.getState().currentTestName?.includes("NO KEY")) {
      expect(harness.weakened).toBeGreaterThan(0);
    }
    if (expect.getState().currentTestName?.includes("locks the committee")) {
      expect(harness.lockedFirst).toBeGreaterThan(0);
    }
  });

  const start = ({ lockFirst = {}, ...rewrite }: Variant) => {
    const ids = { a, b };
    harness.reset({
      ...rewrite,
      lockFirst: Object.fromEntries(
        Object.entries(lockFirst).map(([actor, towns]) => [actor, towns.map((town) => ids[town])]),
      ),
    });
  };

  const call = (actor: string, name: keyof typeof route, body: unknown, ...context: unknown[]) =>
    harness.run(actor, () => route[name](request(body) as never, ...context));
  /** Runs a route as setup and requires it to succeed. */
  const given = async (name: keyof typeof route, body: unknown) => {
    const response = await call("setup", name, body);
    if (!response.ok) throw new Error(`${name}: ${response.status} ${await response.text()}`);
  };

  const submission = (addMemberId: string, town = TOWN_A) => ({ ...town, addMemberId });
  const membership = async (voterRecordId: string, committeeListId = a) =>
    prisma.committeeMembership.findUniqueOrThrow({
      where: {
        voterRecordId_committeeListId_termId: { voterRecordId, committeeListId, termId: TERM_ID },
      },
    });
  const submitted = async (voter: string, town = TOWN_A) => {
    await given("requestAdd", submission(voter, town));
    return (await membership(voter, town === TOWN_A ? a : b)).id;
  };
  const discrepancy = (VRCNUM: string, type: "APPOINTED" | "PETITIONED" = "APPOINTED") =>
    prisma.committeeUploadDiscrepancy.create({
      data: { VRCNUM, committeeId: a, discrepancy: {}, incomingMembershipType: type },
    });
  const tie = (committeeListId: number, ...voters: string[]) => ({
    committeeListId,
    seatNumber: 1,
    primaryDate: "2026-06-23",
    candidates: voters.map((voterRecordId) => ({ voterRecordId, outcome: "TIE", voteCount: 5 })),
  });
  const decide = (actor: string, ...decisions: Array<[string, "confirm" | "reject"]>) =>
    call(
      actor,
      "decisions",
      { decisions: decisions.map(([membershipId, decision]) => ({ membershipId, decision })) },
      { params: Promise.resolve({ meetingId }) },
    );
  const importRoster = (actor: string, ...voters: Array<[string, string?]>) => {
    const line = (vrcnum: string, name = "PAT SAMPLE") => {
      const fields = new Array<string>(52).fill("");
      Object.assign(fields, {
        0: vrcnum, 1: name, 2: "10 Oak St", 4: "Testville", 5: "NY", 6: "14604",
        24: "ELECTED", 25: "LOCK TOWN A/001/001-CC-Democratic",
      });
      return fields.join("\t");
    };
    fs.writeFileSync(
      path.join(directory, "data", "roster.txt"),
      [new Array<string>(52).fill("header").join("\t"), ...voters.map(([v, n]) => line(v, n))].join("\r\n"),
    );
    return call(actor, "bulk", {
      format: "boe-elected-list", fileName: "roster.txt", dryRun: false,
    });
  };

  /** Waits for every actor, then says who was aborted and what each one answered. */
  const outcome = async (running: Record<string, Promise<Response>>) => {
    const statuses: Record<string, number> = {};
    for (const [actor, response] of Object.entries(running)) statuses[actor] = (await response).status;
    const result = { deadlock: harness.victims.length > 0, victims: harness.victims, statuses, other: harness.otherErrors, weakened: harness.weakened, lockedFirst: harness.lockedFirst };
    process.stdout.write(`RESULT ${expect.getState().currentTestName} ${JSON.stringify(result)}\n`);
    return result;
  };

  // 1. bulkLoadUtils.ts, CommitteeList
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["still deadlocks with only FOR NO KEY UPDATE, because the upsert locks too", noKey("CommitteeList"), true],
    ["doesn't with FOR NO KEY UPDATE and the upsert's update empty", { ...noKey("CommitteeList"), emptyCommitteeUpsert: true }, false],
    ["doesn't when the submission locks the committee first", { lockFirst: { leader: ["a"] } }, false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("1 roster import and a Leader submitting the same person: %s", async (_, rewrite, deadlock) => {
    start(rewrite);
    const hold = harness.holdBefore("import", calls("CommitteeMembership", "create"));
    const bulk = importRoster("import", [V]);
    await hold.reached;
    const leader = call("leader", "requestAdd", submission(V));
    await settle(leader);
    hold.release();
    expect((await outcome({ import: bulk, leader })).deadlock).toBe(deadlock);
  });

  // 2. handleCommitteeDiscrepancy/route.ts, CommitteeList
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["doesn't with FOR NO KEY UPDATE", noKey("CommitteeList"), false],
    ["doesn't when the submission locks the committee first", { lockFirst: { leader: ["a"] } }, false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("2 discrepancy accept and a Leader submitting the same person: %s", async (_, rewrite, deadlock) => {
    await discrepancy(V);
    start(rewrite);
    const hold = harness.holdBefore("accept", calls("CommitteeMembership", "create"));
    const accept = call("accept", "accept", { VRCNUM: V, accept: true });
    await hold.reached;
    const leader = call("leader", "requestAdd", submission(V));
    await settle(leader);
    hold.release();
    expect((await outcome({ accept, leader })).deadlock).toBe(deadlock);
  });

  // 2 and 12. The accept waits at committeeDiscrepancyResolution.ts's lock.
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["still deadlocks with FOR NO KEY UPDATE on the discrepancy only", noKey("CommitteeUploadDiscrepancy"), true],
    ["doesn't with FOR NO KEY UPDATE on the committee", noKey("CommitteeList"), false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("12 discrepancy accept and a roster import saving discrepancies: %s", async (_, rewrite, deadlock) => {
    await discrepancy(V);
    start(rewrite);
    const holdImport = harness.holdBefore("import", calls("CommitteeUploadDiscrepancy", "deleteMany"));
    const holdAccept = harness.holdBefore("accept", locks("CommitteeUploadDiscrepancy"));
    const bulk = importRoster("import", [V, "SOMEONE ELSE"]);
    await holdImport.reached;
    const accept = call("accept", "accept", { VRCNUM: V, accept: true });
    await holdAccept.reached;
    holdImport.release();
    await settle(bulk);
    holdAccept.release();
    expect((await outcome({ import: bulk, accept })).deadlock).toBe(deadlock);
  });

  // 3. handleCommitteeDiscrepancy/route.ts, VoterRecord
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["doesn't with FOR NO KEY UPDATE on the voter alone", noKey("VoterRecord"), false],
    ["doesn't when the batch locks the committee first", { lockFirst: { meeting: ["a", "b"] } }, false],
    ["doesn't with the whole proposed fix", fix("b"), false],
  ])("3 accept with address, a meeting batch and a Leader's submission: %s", async (_, rewrite, deadlock) => {
    const inB = await submitted(W, TOWN_B);
    const inA = await submitted(X);
    await discrepancy(V);
    start(rewrite);
    const hold = harness.holdBefore("accept", locks("VoterRecord"));
    const accept = call("accept", "accept", { VRCNUM: V, accept: true, takeAddress: "1 New St" });
    await hold.reached;
    const meeting = decide("meeting", [inB, "confirm"], [inA, "confirm"]);
    await harness.waiters(1);
    const leader = call("leader", "requestAdd", submission(V, TOWN_B));
    await settle(leader, 2);
    hold.release();
    expect((await outcome({ accept, meeting, leader })).deadlock).toBe(deadlock);
  });

  // 4. undo/route.ts, CommitteeList
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["doesn't with FOR NO KEY UPDATE", noKey("CommitteeList"), false],
    ["doesn't when the petition locks the committee first", { lockFirst: { petition: ["a"] } }, false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("4 undo and recording the same seat's petition outcome: %s", async (_, rewrite, deadlock) => {
    await discrepancy(V, "PETITIONED");
    await given("accept", { VRCNUM: V, accept: true });
    start(rewrite);
    const hold = harness.holdBefore("undo", calls("Seat", "updateMany"));
    const undo = call("undo", "undo", { VRCNUM: V });
    await hold.reached;
    const petition = call("petition", "petition", tie(a, W));
    await settle(petition);
    hold.release();
    expect((await outcome({ undo, petition })).deadlock).toBe(deadlock);
  });

  // 5. undo/route.ts, CommitteeMembership
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["still deadlocks with FOR NO KEY UPDATE on both rows", noKey("CommitteeList", "CommitteeMembership"), true],
    ["doesn't when the batch locks the committee first", { lockFirst: { meeting: ["a"] } }, false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("5 undo and a meeting batch rejecting the member's replacement: %s", async (_, rewrite, deadlock) => {
    await discrepancy(V);
    await given("accept", { VRCNUM: V, accept: true });
    await given("requestAdd", {
      ...submission(X), removeMemberId: V, exitReport: { kind: "REMOVAL", removalReason: "DECEASED" },
    });
    const candidate = (await membership(X)).id;
    const other = await submitted(Z);
    start(rewrite);
    const hold = harness.holdBefore("undo", locks("CommitteeMembership"));
    const undo = call("undo", "undo", { VRCNUM: V });
    await hold.reached;
    const meeting = decide("meeting", [candidate, "reject"], [other, "confirm"]);
    await harness.waiters(1);
    hold.release();
    expect((await outcome({ undo, meeting })).deadlock).toBe(deadlock);
  });

  // 6. undo/route.ts, VoterRecord
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["doesn't with FOR NO KEY UPDATE on the voter alone", noKey("VoterRecord"), false],
    ["doesn't when the batch locks the committee first", { lockFirst: { meeting: ["a", "b"] } }, false],
    ["doesn't with the whole proposed fix", fix("a", "b"), false],
  ])("6 undo with address, a meeting batch and a petition outcome: %s", async (_, rewrite, deadlock) => {
    await discrepancy(V);
    await given("accept", { VRCNUM: V, accept: true, takeAddress: "1 New St" });
    const inB = await submitted(W, TOWN_B);
    const inA = await submitted(X);
    start(rewrite);
    const hold = harness.holdBefore("undo", locks("VoterRecord"));
    const undo = call("undo", "undo", { VRCNUM: V });
    await hold.reached;
    const meeting = decide("meeting", [inB, "confirm"], [inA, "confirm"]);
    await harness.waiters(1);
    const petition = call("petition", "petition", tie(b, V));
    await settle(petition, 2);
    hold.release();
    expect((await outcome({ undo, meeting, petition })).deadlock).toBe(deadlock);
  });

  // 7. committee/add/route.ts, CommitteeList
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["doesn't with FOR NO KEY UPDATE", noKey("CommitteeList"), false],
    ["doesn't when the submission locks the committee first", { lockFirst: { leader: ["a"] } }, false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("7 direct add and a Leader submitting the same person: %s", async (_, rewrite, deadlock) => {
    start(rewrite);
    const hold = harness.holdBefore("add", calls("CommitteeMembership", "create"));
    const add = call("add", "add", { ...TOWN_A, memberId: V });
    await hold.reached;
    const leader = call("leader", "requestAdd", submission(V));
    await settle(leader);
    hold.release();
    expect((await outcome({ add, leader })).deadlock).toBe(deadlock);
  });

  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["doesn't with FOR NO KEY UPDATE", noKey("CommitteeList"), false],
    ["doesn't when the petition locks the committee first", { lockFirst: { petition: ["a"] } }, false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("7 direct add of a petitioned member and that seat's petition outcome: %s", async (_, rewrite, deadlock) => {
    start(rewrite);
    const hold = harness.holdBefore("add", calls("Seat", "updateMany"));
    const add = call("add", "add", { ...TOWN_A, memberId: V, membershipType: "PETITIONED" });
    await hold.reached;
    const petition = call("petition", "petition", tie(a, W));
    await settle(petition);
    hold.release();
    expect((await outcome({ add, petition })).deadlock).toBe(deadlock);
  });

  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["doesn't with FOR NO KEY UPDATE", noKey("CommitteeList"), false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("7 direct add of a pending person and a petition outcome naming them: %s", async (_, rewrite, deadlock) => {
    await submitted(X);
    start(rewrite);
    // The add's first wait for the pending row: its own lock if it has one, else the update.
    const hold = harness.holdBefore(
      "add",
      (query) =>
        locks("CommitteeMembership")(query) || calls("CommitteeMembership", "update")(query),
    );
    const add = call("add", "add", { ...TOWN_A, memberId: X });
    await hold.reached;
    const petition = call("petition", "petition", tie(a, X, W));
    await settle(petition);
    hold.release();
    expect((await outcome({ add, petition })).deadlock).toBe(deadlock);
  });

  // 8. membershipConfirmation.ts, CommitteeList
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["doesn't with FOR NO KEY UPDATE", noKey("CommitteeList"), false],
    ["doesn't when the petition locks the committee first", { lockFirst: { petition: ["a"] } }, false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("8 accept and a petition outcome naming the same person: %s", async (_, rewrite, deadlock) => {
    const pending = await submitted(X);
    start(rewrite);
    const hold = harness.holdBefore("confirm", locks("CommitteeMembership"));
    const confirm = call("confirm", "handleRequest", {
      membershipId: pending, acceptOrReject: "accept", meetingRecordId: meetingId,
    });
    await hold.reached;
    const petition = call("petition", "petition", tie(a, X, W));
    await settle(petition);
    hold.release();
    expect((await outcome({ confirm, petition })).deadlock).toBe(deadlock);
  });

  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["still deadlocks with FOR NO KEY UPDATE", noKey("CommitteeList"), true],
    ["doesn't when each batch locks the committee first", { lockFirst: { first: ["a", "b"], second: ["a", "b"] } }, false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("8 two meeting batches with two committees in opposite orders: %s", async (_, rewrite, deadlock) => {
    const inA = await submitted(X);
    const inB = await submitted(Y, TOWN_B);
    start(rewrite);
    const hold = harness.holdBefore("first", locks("CommitteeList"), 2);
    const first = decide("first", [inA, "confirm"], [inB, "confirm"]);
    await hold.reached;
    const second = decide("second", [inB, "confirm"], [inA, "confirm"]);
    await harness.waiters(1);
    hold.release();
    expect((await outcome({ first, second })).deadlock).toBe(deadlock);
  });

  // 9. membershipConfirmation.ts, CommitteeMembership
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["still deadlocks with FOR NO KEY UPDATE", noKey("CommitteeMembership"), true],
    ["doesn't when each batch locks the committee first", { lockFirst: { first: ["a", "b"], second: ["a", "b"] } }, false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("9 two meeting batches with two candidates in opposite orders: %s", async (_, rewrite, deadlock) => {
    const one = await submitted(X);
    const two = await submitted(Y, TOWN_B);
    start(rewrite);
    const hold = harness.holdBefore("first", locks("CommitteeMembership"));
    const first = decide("first", [one, "reject"], [two, "confirm"]);
    await hold.reached;
    const second = decide("second", [two, "reject"], [one, "reject"]);
    await harness.waiters(1);
    hold.release();
    expect((await outcome({ first, second })).deadlock).toBe(deadlock);
  });

  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["doesn't with FOR NO KEY UPDATE", noKey("CommitteeList"), false],
    ["still deadlocks when the batch locks the committee first but relocks it FOR UPDATE", { lockFirst: { meeting: ["a", "b"] } }, true],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("8 meeting batch and a change to the seats per committee: %s", async (_, rewrite, deadlock) => {
    const inA = await submitted(X);
    const inB = await submitted(Y, TOWN_B);
    start(rewrite);
    const hold = harness.holdBefore("meeting", locks("CommitteeList"), 2);
    const meeting = decide("meeting", [inB, "confirm"], [inA, "confirm"]);
    await hold.reached;
    const governance = call("governance", "governance", {
      requiredPartyCode: "DEM", maxSeatsPerLted: 5, requireAssemblyDistrictMatch: false,
      nonOverridableIneligibilityReasons: [],
    });
    await settle(governance);
    hold.release();
    expect((await outcome({ meeting, governance })).deadlock).toBe(deadlock);
  });

  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["still deadlocks with FOR NO KEY UPDATE", noKey("CommitteeList", "CommitteeMembership"), true],
    ["doesn't when the batch locks the committee first", { lockFirst: { meeting: ["a"] } }, false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("9 accept and a meeting batch that rejects the same person first: %s", async (_, rewrite, deadlock) => {
    const one = await submitted(X);
    const two = await submitted(Y);
    start(rewrite);
    const hold = harness.holdBefore("confirm", locks("CommitteeMembership"));
    const confirm = call("confirm", "handleRequest", {
      membershipId: one, acceptOrReject: "accept", meetingRecordId: meetingId,
    });
    await hold.reached;
    const meeting = decide("meeting", [one, "reject"], [two, "confirm"]);
    await harness.waiters(1);
    hold.release();
    expect((await outcome({ confirm, meeting })).deadlock).toBe(deadlock);
  });

  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["still deadlocks with FOR NO KEY UPDATE", noKey("CommitteeList", "CommitteeMembership"), true],
    ["doesn't when the petition locks the committee first", { lockFirst: { petition: ["a"] } }, false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("9 accept of a replacement and a petition outcome naming both people: %s", async (_, rewrite, deadlock) => {
    await given("add", { ...TOWN_A, memberId: V });
    await given("requestAdd", {
      ...submission(X), removeMemberId: V, exitReport: { kind: "REMOVAL", removalReason: "DECEASED" },
    });
    const candidate = (await membership(X)).id;
    start(rewrite);
    const hold = harness.holdBefore("confirm", calls("CommitteeMembership", "update"));
    const confirm = call("confirm", "handleRequest", {
      membershipId: candidate, acceptOrReject: "accept", meetingRecordId: meetingId,
    });
    await hold.reached;
    const petition = call("petition", "petition", tie(a, V, X));
    await harness.waiters(1);
    hold.release();
    expect((await outcome({ confirm, petition })).deadlock).toBe(deadlock);
  });

  // 10. membershipExit.ts, CommitteeMembership
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["doesn't with FOR NO KEY UPDATE", noKey("CommitteeMembership"), false],
    ["doesn't with the whole proposed fix", fix(), false],
  ])("10 roster import removing two members, a rescan and an exit report: %s", async (_, rewrite, deadlock) => {
    for (const [index, voterRecordId] of [V, W].entries()) {
      await prisma.committeeMembership.create({
        data: {
          id: `m-${index + 1}`, voterRecordId, committeeListId: a, termId: TERM_ID,
          status: "ACTIVE", membershipType: "APPOINTED", seatNumber: index + 1,
        },
      });
    }
    // The first has a flag the rescan will clear; the second needs a new one.
    await prisma.eligibilityFlag.create({
      data: {
        membershipId: "m-1", committeeListId: a, voterRecordId: V, termId: TERM_ID,
        reason: "PARTY_MISMATCH", status: "PENDING",
      },
    });
    await prisma.voterRecord.update({ where: { VRCNUM: W }, data: { party: "REP" } });
    start(rewrite);
    const hold = harness.holdBefore("import", calls("CommitteeMembership", "update"), 2);
    const bulk = importRoster("import", [X]);
    await hold.reached;
    const rescan = call("rescan", "rescan", { termId: TERM_ID });
    await harness.waiters(1);
    const report = await call("reporter", "exitReport", {
      ...TOWN_A, memberId: W, kind: "REMOVAL", removalReason: "DECEASED",
    });
    expect(report.status).toBe(201);
    hold.release();
    expect((await outcome({ import: bulk, rescan })).deadlock).toBe(deadlock);
  });

  // 11. boundaryCheck.ts, CommitteeTerm
  it.each<[string, Variant, boolean]>([
    ["keeps a new committee out until it commits", MAIN, true],
    ["lets one in with FOR NO KEY UPDATE", noKey("CommitteeTerm"), false],
  ])("11 boundary check: %s", async (_, rewrite, waits) => {
    const { applyBoundaryFile } = await import("~/lib/boundaries/boundaryCheck");
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE "CommitteeList" CASCADE`);
    const eds = Object.entries(small.eds).map(([code, { town, c }]) => ({
      code: Number(code), town, x: small.origin[0]! + c[0]!, y: small.origin[1]! - c[1]!,
    }));
    const place = (code: number) => ({
      legDistrict: Math.floor(code / 1000), electionDistrict: code % 1000,
    });
    await prisma.committeeList.createMany({
      data: eds.map(({ code, town }) => ({ cityTown: town, ...place(code), termId: TERM_ID })),
    });
    await prisma.voterRecord.deleteMany();
    await prisma.voterRecord.createMany({
      data: eds.map(({ code }) => ({
        VRCNUM: `B${code}`, houseNum: code, street: "Test Street", zipCode: "14600",
        L_T: String(place(code).legDistrict).padStart(2, "0"),
        electionDistrict: place(code).electionDistrict,
        latestRecordEntryYear: 2026, latestRecordEntryNumber: 1,
      })),
    });
    start(rewrite);
    const hold = harness.holdBefore("check", calls("CommitteeTerm", "update"));
    const check = harness.run("check", () =>
      applyBoundaryFile(prisma, {
        termId: TERM_ID,
        file: parseBoundaryFile(small),
        addressPoints: {
          crs: "EPSG:26918",
          points: eds.map(({ code, x, y }) => [code, "Test Street", "14600", x, y]),
        },
        fileName: "small.json",
        actor: { userId: ADMIN_ID, userRole: PrivilegeLevel.Admin },
      }),
    );
    await hold.reached;
    let created = false;
    const insert = harness.run("insert", async () => {
      await prisma.committeeList.create({ data: { ...TOWN_A, electionDistrict: 99, termId: TERM_ID } });
      created = true;
    });
    if (waits) await harness.waiters(1);
    else await insert;
    expect(created).toBe(!waits);
    hold.release();
    expect((await check).changed).toBe(true);
    await insert;
    expect(harness.victims).toEqual([]);
  });

  // 13. petitionedSeatBackfill.ts, Seat
  it.each<[string, Variant, boolean]>([
    ["deadlocks", MAIN, true],
    ["still deadlocks with FOR NO KEY UPDATE", noKey("Seat"), true],
    ["doesn't when the backfill locks the table first", MAIN, false],
  ])("13 seat backfill and a change to the seats per committee: %s", async (title, rewrite, deadlock) => {
    const { applyPetitionedSeatBackfill } = await import("~/lib/committees/petitionedSeatBackfill");
    start(rewrite);
    const hold = harness.holdBefore("governance", calls("Seat", "updateMany"), 2);
    const governance = call("governance", "governance", {
      requiredPartyCode: "DEM", maxSeatsPerLted: 5, requireAssemblyDistrictMatch: false,
      nonOverridableIneligibilityReasons: [],
    });
    await hold.reached;
    const actor = { userId: ADMIN_ID, userRole: PrivilegeLevel.Admin };
    const backfill = harness.run("backfill", () =>
      title.includes("table")
        ? prisma.$transaction(async (tx) => {
            await tx.$executeRaw`LOCK TABLE "Seat" IN SHARE ROW EXCLUSIVE MODE`;
            return applyPetitionedSeatBackfill(
              { $transaction: (run: (inner: typeof tx) => unknown) => run(tx) } as never,
              TERM_ID,
              actor,
            );
          })
        : applyPetitionedSeatBackfill(prisma, TERM_ID, actor),
    ).then(() => ({ status: 200 }) as Response, () => ({ status: 500 }) as Response);
    await harness.waiters(1);
    hold.release();
    expect((await outcome({ governance, backfill })).deadlock).toBe(deadlock);
  });

  /** Waits until `running` answers or is stuck behind a lock. */
  async function settle(running: Promise<Response>, waiters = 1): Promise<void> {
    await Promise.race([running, harness.waiters(waiters)]);
  }
});
