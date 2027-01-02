import { decidePetitionOutcomes } from "~/lib/committees/petitionResult";

const decide = (...votes: Array<number | undefined>) =>
  decidePetitionOutcomes(votes, 4);

describe("decidePetitionOutcomes", () => {
  it("leaves everyone unopposed when there are no more candidates than seats", () => {
    expect(decide(undefined, 3, undefined, 0)).toEqual({
      outcomes: ["UNOPPOSED", "UNOPPOSED", "UNOPPOSED", "UNOPPOSED"],
      tiedSeatCount: 0,
    });
  });

  it("gives the seats to the top four", () => {
    expect(decide(5, 50, 20, 40, 30, 10)).toEqual({
      outcomes: ["LOST", "WON", "WON", "WON", "WON", "LOST"],
      tiedSeatCount: 0,
    });
  });

  it("leaves the last seat vacant when two tie for it, and still has losers", () => {
    expect(decide(50, 40, 30, 20, 20, 5)).toEqual({
      outcomes: ["WON", "WON", "WON", "TIE", "TIE", "LOST"],
      tiedSeatCount: 1,
    });
  });

  it("leaves every seat a tie reaches vacant", () => {
    expect(decide(50, 20, 20, 20, 20)).toEqual({
      outcomes: ["WON", "TIE", "TIE", "TIE", "TIE"],
      tiedSeatCount: 3,
    });
    expect(decide(7, 7, 7, 7, 7)?.tiedSeatCount).toBe(4);
  });

  it("lets a tie among winners, or among losers, decide nothing", () => {
    expect(decide(50, 50, 30, 20, 10, 10)?.outcomes).toEqual([
      "WON", "WON", "WON", "WON", "LOST", "LOST",
    ]);
  });

  it("can't decide a primary with a vote count missing", () => {
    expect(decide(50, 40, 30, 20, undefined)).toBeNull();
  });
});
