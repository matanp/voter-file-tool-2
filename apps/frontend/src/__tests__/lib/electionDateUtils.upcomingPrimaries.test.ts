import { upcomingPrimaries } from "~/lib/electionDateUtils";

const day = (d: string, isPrimary: boolean, id = 1) => ({
  id,
  date: new Date(`${d}T00:00:00Z`),
  isPrimary,
});

describe("upcomingPrimaries", () => {
  it("keeps upcoming primaries, oldest first, and drops past dates and other elections", () => {
    const dates = [
      day("2028-06-27", true, 1),
      day("2026-06-23", true, 2),
      day("2027-11-02", false, 3),
      day("2027-06-22", true, 4),
      day("2027-02-02", true, 5),
    ];

    expect(
      upcomingPrimaries(dates, new Date("2026-12-25T12:00:00Z")).map(
        ({ id }) => id,
      ),
    ).toEqual([5, 4, 1]);
  });

  it("offers a primary through the end of its own day in New York", () => {
    const dates = [day("2026-06-23", true)];
    const offered = (now: string) =>
      upcomingPrimaries(dates, new Date(now)).length;

    // 11:59pm and 12:01am Eastern Daylight Time, on either side of midnight.
    expect(offered("2026-06-24T03:59:00Z")).toBe(1);
    expect(offered("2026-06-24T04:01:00Z")).toBe(0);
  });

  it("reads dates that arrived as JSON strings", () => {
    expect(
      upcomingPrimaries(
        [{ date: "2027-06-22T00:00:00.000Z", isPrimary: true }],
        new Date("2026-12-25T12:00:00Z"),
      ),
    ).toHaveLength(1);
  });
});
