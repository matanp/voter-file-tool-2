/**
 * SRS 2.7 — Unit tests for computeDesignationWeightFromData, the frontend adapter
 * over shared-prisma's designation-weight engine.
 */

import { Prisma } from "@prisma/client";
import { computeDesignationWeightFromData } from "~/lib/designationWeight";
import { DEFAULT_ACTIVE_TERM_ID } from "../../utils/testUtils";

/** Helper to build a mock Seat record. */
function mockSeat(overrides: {
  seatNumber: number;
  isPetitioned?: boolean;
  weight?: number | null;
}) {
  return {
    id: `seat-${String(overrides.seatNumber)}`,
    committeeListId: 1,
    termId: DEFAULT_ACTIVE_TERM_ID,
    seatNumber: overrides.seatNumber,
    isPetitioned: overrides.isPetitioned ?? false,
    weight:
      overrides.weight != null ? new Prisma.Decimal(overrides.weight) : null,
  };
}

/** Helper to build a mock active membership on a seat. */
function mockActiveMembership(overrides: {
  seatNumber: number;
  membershipType?: "PETITIONED" | "APPOINTED";
  voterRecordId?: string;
}) {
  return {
    seatNumber: overrides.seatNumber,
    membershipType: overrides.membershipType ?? "PETITIONED",
    voterRecordId:
      overrides.voterRecordId ?? `voter-${String(overrides.seatNumber)}`,
  };
}

type SeatInput = ReturnType<typeof mockSeat>;
type MembershipInput = ReturnType<typeof mockActiveMembership>;

function compute(seats: SeatInput[], activeMemberships: MembershipInput[]) {
  return computeDesignationWeightFromData({
    committeeListId: 1,
    termId: DEFAULT_ACTIVE_TERM_ID,
    seats,
    activeMemberships,
  });
}

describe("computeDesignationWeightFromData", () => {
  it("returns total 0 when no petitioned seats exist", () => {
    const seats = [
      mockSeat({ seatNumber: 1, isPetitioned: false, weight: 0.25 }),
      mockSeat({ seatNumber: 2, isPetitioned: false, weight: 0.25 }),
    ];
    const memberships = [mockActiveMembership({ seatNumber: 1 })];

    const result = compute(seats, memberships);

    expect(result.totalWeight).toBe(0);
    expect(result.totalContributingSeats).toBe(0);
    expect(result.seats).toHaveLength(2);
    for (const seat of result.seats) {
      expect(seat.contributes).toBe(false);
    }
  });

  it("contributes weight for petitioned + occupied seats", () => {
    const seats = [
      mockSeat({ seatNumber: 1, isPetitioned: true, weight: 0.25 }),
      mockSeat({ seatNumber: 2, isPetitioned: true, weight: 0.25 }),
    ];
    const memberships = [
      mockActiveMembership({ seatNumber: 1, membershipType: "PETITIONED" }),
      mockActiveMembership({ seatNumber: 2, membershipType: "PETITIONED" }),
    ];

    const result = compute(seats, memberships);

    expect(result.totalWeight).toBe(0.5);
    expect(result.totalContributingSeats).toBe(2);
    expect(result.seats[0]?.contributes).toBe(true);
    expect(result.seats[0]?.contributionWeight).toBe(0.25);
    expect(result.seats[1]?.contributes).toBe(true);
    expect(result.seats[1]?.contributionWeight).toBe(0.25);
  });

  it("returns zero contribution for petitioned + vacant seats", () => {
    const seats = [
      mockSeat({ seatNumber: 1, isPetitioned: true, weight: 0.25 }),
      mockSeat({ seatNumber: 2, isPetitioned: true, weight: 0.25 }),
    ];
    const memberships: MembershipInput[] = [];

    const result = compute(seats, memberships);

    expect(result.totalWeight).toBe(0);
    expect(result.totalContributingSeats).toBe(0);
    for (const seat of result.seats) {
      expect(seat.contributes).toBe(false);
      expect(seat.contributionWeight).toBe(0);
      expect(seat.isOccupied).toBe(false);
    }
  });

  it("returns zero contribution for non-petitioned + occupied seats", () => {
    const seats = [
      mockSeat({ seatNumber: 1, isPetitioned: false, weight: 0.25 }),
    ];
    const memberships = [
      mockActiveMembership({ seatNumber: 1, membershipType: "APPOINTED" }),
    ];

    const result = compute(seats, memberships);

    expect(result.totalWeight).toBe(0);
    expect(result.seats[0]?.isPetitioned).toBe(false);
    expect(result.seats[0]?.isOccupied).toBe(true);
    expect(result.seats[0]?.contributes).toBe(false);
  });

  it("contributes weight for appointed occupant in petitioned seat", () => {
    const seats = [
      mockSeat({ seatNumber: 1, isPetitioned: true, weight: 0.5 }),
    ];
    const memberships = [
      mockActiveMembership({ seatNumber: 1, membershipType: "APPOINTED" }),
    ];

    const result = compute(seats, memberships);

    expect(result.totalWeight).toBe(0.5);
    expect(result.totalContributingSeats).toBe(1);
    expect(result.seats[0]?.occupantMembershipType).toBe("APPOINTED");
    expect(result.seats[0]?.contributes).toBe(true);
    expect(result.seats[0]?.contributionWeight).toBe(0.5);
  });

  it("excludes petitioned seats with null weight and reports metadata", () => {
    const seats = [
      mockSeat({ seatNumber: 1, isPetitioned: true, weight: null }),
      mockSeat({ seatNumber: 2, isPetitioned: true, weight: 0.25 }),
    ];
    const memberships = [
      mockActiveMembership({ seatNumber: 1 }),
      mockActiveMembership({ seatNumber: 2 }),
    ];

    const result = compute(seats, memberships);

    expect(result.totalWeight).toBe(0.25);
    expect(result.totalContributingSeats).toBe(1);
    expect(result.missingWeightSeatNumbers).toEqual([1]);
    expect(result.seats[0]?.seatWeight).toBeNull();
    expect(result.seats[0]?.contributes).toBe(false);
  });

  it("throws on duplicate active memberships for the same seat", () => {
    const seats = [
      mockSeat({ seatNumber: 1, isPetitioned: true, weight: 0.25 }),
    ];
    const memberships = [
      mockActiveMembership({
        seatNumber: 1,
        voterRecordId: "voter-a",
      }),
      mockActiveMembership({
        seatNumber: 1,
        voterRecordId: "voter-b",
      }),
    ];

    expect(() => compute(seats, memberships)).toThrow(
      /Data integrity error.*duplicate active memberships.*seat 1/,
    );
  });

  it("handles mixed scenario: some petitioned, some not, some vacant", () => {
    const seats = [
      mockSeat({ seatNumber: 1, isPetitioned: true, weight: 0.25 }),
      mockSeat({ seatNumber: 2, isPetitioned: false, weight: 0.25 }),
      mockSeat({ seatNumber: 3, isPetitioned: true, weight: 0.25 }),
      mockSeat({ seatNumber: 4, isPetitioned: true, weight: null }),
    ];
    const memberships = [
      mockActiveMembership({ seatNumber: 1, membershipType: "PETITIONED" }),
      mockActiveMembership({ seatNumber: 2, membershipType: "APPOINTED" }),
      // seat 3 vacant, seat 4 also vacant
    ];

    const result = compute(seats, memberships);

    // Only seat 1 contributes (petitioned + occupied)
    expect(result.totalWeight).toBe(0.25);
    expect(result.totalContributingSeats).toBe(1);
    expect(result.missingWeightSeatNumbers).toEqual([4]);

    // Seat 1: petitioned + occupied => contributes
    expect(result.seats[0]?.contributes).toBe(true);
    // Seat 2: not petitioned => doesn't contribute
    expect(result.seats[1]?.contributes).toBe(false);
    // Seat 3: petitioned + vacant => doesn't contribute
    expect(result.seats[2]?.contributes).toBe(false);
    expect(result.seats[2]?.isOccupied).toBe(false);
    // Seat 4: petitioned + null weight => doesn't contribute
    expect(result.seats[3]?.contributes).toBe(false);
  });

  it("returns empty seats array when no seats exist", () => {
    const seats: SeatInput[] = [];
    const memberships: MembershipInput[] = [];

    const result = compute(seats, memberships);

    expect(result.totalWeight).toBe(0);
    expect(result.totalContributingSeats).toBe(0);
    expect(result.seats).toHaveLength(0);
    expect(result.missingWeightSeatNumbers).toEqual([]);
  });
});
