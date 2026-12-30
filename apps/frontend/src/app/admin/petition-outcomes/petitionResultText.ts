import type { MembershipStatus } from "@prisma/client";
import { isPetitionWin } from "~/lib/committees/petitionResult";
import type { PetitionResultPreview } from "~/lib/validations/committee";

type Place = { status: MembershipStatus; seatNumber: number | null };

const inSeat = (seatNumber: number | null) =>
  seatNumber === null ? "" : ` in seat ${seatNumber}`;

const seatList = (seats: readonly number[]) =>
  `${seats.length === 1 ? "Seat" : "Seats"} ${new Intl.ListFormat("en-US").format(seats.map(String))}`;

const STATUS_TEXT: Record<Exclude<MembershipStatus, "ACTIVE">, string> = {
  SUBMITTED: "submitted for review",
  CONFIRMED: "confirmed",
  REJECTED: "rejected",
  RESIGNED: "resigned",
  REMOVED: "removed",
  PETITIONED_LOST: "lost a petition",
  PETITIONED_TIE: "tied in a petition",
};

/** What recording the result does to a candidate. */
export function effectText({
  current,
  outcome,
  seatNumber,
}: PetitionResultPreview["candidates"][number]): string {
  const sitting = current?.status === "ACTIVE";
  if (isPetitionWin(outcome)) {
    if (sitting) return `Already a member. Stays${inSeat(seatNumber)}.`;
    const joins = `Joins the committee${inSeat(seatNumber)}.`;
    return current && current.status !== "ACTIVE"
      ? `${joins} Their record here now says ${STATUS_TEXT[current.status]}.`
      : joins;
  }
  return sitting
    ? `Leaves the committee. Now${inSeat(current.seatNumber) || " a member"}.`
    : "Doesn't join the committee.";
}

/** Where reopening the result puts a candidate. */
export function beforeResultText(before: Place | null): string {
  if (!before) return "not on this committee's records";
  return before.status === "ACTIVE"
    ? `a member${inSeat(before.seatNumber)}`
    : STATUS_TEXT[before.status];
}

export const tiedSeatsText = (seats: readonly number[]) =>
  `${seatList(seats)} ${seats.length === 1 ? "stays" : "stay"} vacant because of a tie, and ${seats.length === 1 ? "counts" : "count"} as petitioned.`;

export const unmarkedSeatsText = (seats: readonly number[]) =>
  `${seatList(seats)} ${seats.length === 1 ? "stops" : "stop"} counting as petitioned, because the winner who petitioned for ${seats.length === 1 ? "it" : "them"} now has another seat.`;
