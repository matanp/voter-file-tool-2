/** Who wins a committee's seats when its petition result is entered. Shared by server and client. */

export const PETITION_OUTCOMES = ["WON", "UNOPPOSED", "LOST", "TIE"] as const;
export type PetitionOutcome = (typeof PETITION_OUTCOMES)[number];

export const PETITION_OUTCOME_LABELS: Record<PetitionOutcome, string> = {
  WON: "Won",
  UNOPPOSED: "Unopposed",
  LOST: "Lost",
  TIE: "Tied",
};

export const isPetitionWin = (outcome: PetitionOutcome): boolean =>
  outcome === "WON" || outcome === "UNOPPOSED";

export type DecidedPetition = {
  /** In the order the candidates were given. */
  outcomes: PetitionOutcome[];
  /** Seats nobody won because the candidates level for them tied. */
  tiedSeatCount: number;
};

/**
 * With no more candidates than seats there is no primary, and everyone is unopposed. Otherwise the
 * top vote-getters win. When the last seats fall to more candidates than there are seats left, all
 * of those candidates tie and the seats stay vacant. Null when a vote count is needed and missing.
 */
export function decidePetitionOutcomes(
  votes: ReadonlyArray<number | null | undefined>,
  seatCount: number,
): DecidedPetition | null {
  if (votes.length <= seatCount) {
    return { outcomes: votes.map(() => "UNOPPOSED"), tiedSeatCount: 0 };
  }
  const counted = votes.filter((v): v is number => v != null);
  if (counted.length < votes.length) return null;

  const ranked = [...counted].sort((a, b) => b - a);
  const lastSeat = ranked[seatCount - 1]!;
  const tied = ranked[seatCount] === lastSeat;
  const outcomes = counted.map((v): PetitionOutcome => {
    if (v > lastSeat) return "WON";
    if (v < lastSeat) return "LOST";
    return tied ? "TIE" : "WON";
  });
  return {
    outcomes,
    tiedSeatCount: tied
      ? seatCount - outcomes.filter((o) => o === "WON").length
      : 0,
  };
}
